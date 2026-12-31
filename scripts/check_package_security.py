"""Inspect both release archives without running any packaged code."""

import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit
import zipfile

# Each release artifact currently unpacks to less than 12 MiB.
MAX_BYTES = 32 * 1024 * 1024
BASELINE = Path(__file__).with_name("package-security-baseline.json")
# Removed interfaces must stay out of both archives, even if an old allowance returns.
RETIRED_INTERFACES = {"c86dd1d8e8ba3c97d9e6738a01a5e98aee149698a13fcdf5d3f560a2abedda90"}
TEXT_TYPES = {".js", ".jsx", ".json", ".md", ".css", ".svg", ".html", ".py", ".yaml"}
GIT_HOSTS = {"github.com", "gitlab.com", "gitee.com", "bitbucket.org"}
PUBLIC_SUBDOMAINS = {"www", "docs", "developers", "template", "yidalogin", "ding",
                     "demo", "example", "tenant"}


class Rejected(Exception):
    pass


def entries(path, scope):
    # Never extract archive-controlled links or special files.
    if not 0 < path.stat().st_size <= MAX_BYTES:
        raise Rejected("archive size")
    if scope == "npm":
        with gzip.open(path) as gz:
            data = gz.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise Rejected("tar size")
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
            for item in archive:
                if item.isdir():
                    continue
                if not item.isfile() or item.issparse() or not item.name.startswith("package/"):
                    raise Rejected("invalid tar entry")
                yield item.name[len("package/"):], archive.extractfile(item).read()
    else:
        with zipfile.ZipFile(path) as archive:
            if sum(item.file_size for item in archive.infolist()) > MAX_BYTES:
                raise Rejected("zip size")
            for item in archive.infolist():
                if item.is_dir():
                    continue
                if stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG):
                    raise Rejected("invalid zip entry")
                yield item.filename, archive.read(item)


def check_path(name):
    parts = name.lower().split("/")
    if any(not part or part.startswith(".") for part in parts) or "\\" in name or ":" in name:
        raise Rejected("hidden or unsafe path")
    if not name.isprintable() or any(part in {"node_modules", "tests", "credentials"} for part in parts):
        raise Rejected("local files")
    leaf = parts[-1]
    if parts[0] == "docs" or parts[:3] == ["project", "pages", "specs"] or leaf.endswith(".page-spec.json"):
        raise Rejected("local documentation or generated page")
    if leaf.startswith(("auth-token", "cookies.", "credentials.", "secrets.", "session.")):
        raise Rejected("sensitive filename")
    if name != "LICENSE" and Path(leaf).suffix not in TEXT_TYPES | {".png"}:
        raise Rejected("unapproved file type")


def check_config(value):
    if isinstance(value, list):
        for child in value:
            check_config(child)
    elif isinstance(value, dict):
        for key, child in value.items():
            field = key.lower().replace("_", "").replace("-", "")
            if isinstance(child, str) and child.strip():
                if field in {"password", "token", "accesstoken", "refreshtoken", "clientsecret", "apikey",
                             "csrftoken", "systemtoken"}:
                    if not re.fullmatch(r"\$\{[A-Za-z_]\w*\}", child):
                        raise Rejected("literal credential in configuration")
                if field == "registry" and child.rstrip("/") != "https://registry.npmjs.org":
                    raise Rejected("unapproved registry")
            check_config(child)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def business_identifiers(text, known):
    # Include escaped JSON inside connector examples and Markdown code spans.
    numeric_field = False
    in_list = False
    end = 0
    text = text.replace("用户id", "userid")
    for match in re.finditer(r"[a-z0-9_-]+", text):
        raw = match.group()
        word = raw.strip("_-")
        key = digest(word) if len(word) >= 8 else None
        if key in RETIRED_INTERFACES:
            raise Rejected("retired interface")
        separator = text[end:match.start()] if numeric_field else ""
        if "]" in separator or "}" in separator or (in_list and "," not in separator):
            numeric_field = False
        if numeric_field and word.isdigit() and len(word) >= 8:
            yield word
        elif key in known:
            yield word
        elif re.fullmatch(r"http_[0-9a-f]{32}", word):
            yield word
        elif word.startswith(("app_", "form-", "form_", "report-", "tproc-", "lproc-")):
            prefix, _, value = word.replace("-", "_").partition("_")
            value = value.lstrip("_")
            minimum = 16 if prefix == "app" else 28
            if len(value) >= minimum and value.isalnum() and set(value) != {"x"}:
                yield word
        # Keep the field context across comma-separated IDs, including JSON arrays.
        field = word.replace("_", "").replace("-", "")
        in_list = numeric_field and word.isdigit()
        numeric_field = (
            field in {"userid", "processid", "receivers", "deptids", "departmentids"}
            or raw in {"--user", "--initiate-approval-initiator-user"}
            or word.startswith("employeefield_")
            or in_list
        )
        end = match.end()


def check_local_examples(text):
    paths = text.replace("\\\\", "/").replace("\\", "/")
    for match in re.finditer(r"/(Users|home)/[\w.-]+/", paths):
        if not match.start() or paths[match.start() - 1] in " \t\n\r'\"\x60(:=/":
            raise Rejected("local user path")
    for line in text.splitlines():
        lower = line.lower()
        if "formatter(" in lower and ("cnmobile" in lower or "card" in lower):
            if re.search(r"[0-9]{11,}", lower.replace(" ", "")):
                raise Rejected("literal phone or card number")
        if "csrf" not in lower:
            continue
        compact = lower.replace("_", "").replace("-", "")
        if "csrftoken" not in compact:
            continue
        # Check literal assignments and example columns, not dynamic token reads.
        tail = compact.partition("csrftoken")[2].lstrip(" '\"\x60")
        if tail.startswith((":", "=")):
            value = tail[1:].lstrip()
            if value.startswith(("'", '"', "\x60")) and re.match(r"[a-z0-9]{16,}", value[1:]):
                raise Rejected("literal CSRF token")
        if "|" in line and re.search(r"\x60[a-z0-9]{24,}\x60", compact):
            raise Rejected("literal CSRF token")


def check_text(text, known, allowances):
    if "\0" in text:
        raise Rejected("binary data in text")
    if re.search(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----", text):
        raise Rejected("private key")
    check_local_examples(text)
    for host in re.findall(r"\bgit@([\w.-]+)[:/]", text, re.I):
        if host.lower() not in GIT_HOSTS:
            raise Rejected("unapproved git host")
    for match in re.finditer(r"""(?:https?|ssh|git)://[^\s'"<>\x60]+""", text, re.I):
        # Strip prose delimiters while keeping bracketed IPv6 hosts intact.
        link = match.group().rstrip("），。：、")
        url = urlsplit(link if "[" in link else link.rstrip("]"))
        if url.password:
            raise Rejected("URL with password")
        host = (url.hostname or "").rstrip(".")
        if host.endswith((".internal", ".corp", ".lan")):
            raise Rejected("internal service URL")
        prefix = text[max(0, match.start() - 24):match.start()].lower().rstrip()
        repo = prefix.endswith(("git+", "git clone")) or url.path.rstrip(").,").endswith(".git")
        if (repo or url.scheme in {"ssh", "git"}) and host not in GIT_HOSTS:
            raise Rejected("unapproved git host")
        if prefix.endswith(("--registry", "registry=")) and host != "registry.npmjs.org":
            raise Rejected("unapproved registry")

    # Existing identifiers are scoped to an exact artifact, path, digest and count.
    # These allowances never exempt Gitleaks findings.
    lower = text.lower()
    if re.search(r"\b(openyida|yida) ai (text|txt)\b", " ".join(lower.split())):
        raise Rejected("retired CLI command")
    for identifier in business_identifiers(lower, known):
        key = digest(identifier)
        if allowances.get(key, 0) <= 0:
            raise Rejected("unreviewed business identifier or runtime interface")
        allowances[key] -= 1
    for token in re.findall(r"[a-z0-9.-]+", lower):
        token = token.strip(".")
        if "." not in token and not re.fullmatch(r"ding[0-9a-f]{16,32}", token):
            continue
        key = digest(token)
        if allowances.get(key, 0) > 0:
            allowances[key] -= 1
            continue
        if "." not in token:
            raise Rejected("organization identifier")
        if token.endswith(".aliwork.com") and token[:-len(".aliwork.com")] not in PUBLIC_SUBDOMAINS:
            raise Rejected("unreviewed tenant host")
        if key in known or digest(".".join(token.split(".")[-2:])) in known:
            raise Rejected("unreviewed private host")


def scan(root):
    # Never print scanner output, including diagnostics that may contain snippets.
    binary = os.environ.get("RELEASE_GITLEAKS_BIN", "gitleaks")
    result = subprocess.run(
        [binary, "dir", "--ignore-gitleaks-allow", "--redact=100", "--no-banner",
         "--no-color", "--log-level", "warn", "--report-format", "json", "--report-path", "-",
         "--exit-code", "10", root.name],
        cwd=root.parent, capture_output=True, timeout=120,
        env={"PATH": os.environ["PATH"], "HOME": str(root.parent)},
    )
    if result.returncode == 10:
        raise Rejected("credential detected")
    if result.returncode or result.stderr or json.loads(result.stdout) != []:
        raise Rejected("incomplete credential scan")


def check_archive(path, scope, baseline):
    known = {key for files in baseline.values() for counts in files.values() for key in counts}
    required = {"package.json", "bin/yida.js", "yida-skills/SKILL.md"} if scope == "npm" else {"SKILL.md"}
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / scope
        seen = set()
        for name, data in entries(path, scope):
            check_path(name)
            if name.casefold() in seen:
                raise Rejected("duplicate entry")
            seen.add(name.casefold())
            required.discard(name)
            if name.lower().endswith(".png"):
                if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise Rejected("invalid image")
            else:
                text = data.decode("utf-8")
                if name.lower().endswith(".json"):
                    check_config(json.loads(text))
                check_text(text, known, baseline[scope].get(name, {}).copy())
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        if required:
            raise Rejected("missing package entry")
        scan(root)
        print(f"{scope} passed ({len(seen)} files)")


def main():
    if len(sys.argv) != 3:
        sys.exit("Usage: npm run check:package-security -- <package.tgz> <skills.zip>")
    scope = "baseline"
    try:
        baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
        for scope, filename in zip(("npm", "skills"), sys.argv[1:]):
            check_archive(Path(filename), scope, baseline)
    except Rejected as error:
        sys.exit(f"Release blocked ({scope}): {error}")
    except Exception:
        sys.exit(f"Release blocked ({scope}): unable to read or fully scan artifact")


if __name__ == "__main__":
    main()
