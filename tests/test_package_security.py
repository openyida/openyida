"""Offline integration tests using the release job's pinned Gitleaks executable."""

import io
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from scripts import check_package_security as guard


class PackageSecurityTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tgz = Path(tmp.name) / "release.tgz"
        self.zip = Path(tmp.name) / "skills.zip"
        self.pack_npm()
        self.pack_skills()

    def pack_npm(self, extra=None):
        files = {"package.json": b'{"name":"openyida"}', "bin/yida.js": b"// cli",
                 "yida-skills/SKILL.md": b"help"}
        with tarfile.open(self.tgz, "w:gz") as tar:
            for name, data in {**files, **(extra or {})}.items():
                entry = tarfile.TarInfo("package/" + name)
                entry.size = len(data)
                tar.addfile(entry, io.BytesIO(data))

    def pack_skills(self, extra=None):
        with zipfile.ZipFile(self.zip, "w") as archive:
            archive.writestr("SKILL.md", "help")
            for path, data in (extra or {}).items():
                archive.writestr(path, data)

    def run_guard(self, path=None):
        env = os.environ.copy()
        if path is not None:
            env.pop("RELEASE_GITLEAKS_BIN", None)
            env["PATH"] = path
        return subprocess.run(
            [sys.executable, "-B", guard.__file__, self.tgz, self.zip],
            capture_output=True, text=True, env=env, timeout=30,
        )

    def test_clean_artifacts_and_placeholders(self):
        self.pack_npm({"lib/config.json": b'{"token":"$' + b'{API_TOKEN}"}'})
        self.pack_skills({"examples.md": (
            "http://[::1] https://github.com/openyida/openyida.git\n"
            "https://www.aliwork.com/APP_XXX/FORM-XXX https://example.com/site/home/page/\n"
            'userId: "USER_ID" priority: 2147483647 date: 1719705600000\n'
            '--user USER_ID --dept-ids DEPT_ID Http_XXX LPROC-XXX\n'
            'formatter("card", cardNumber) formatter("cnmobile", phoneNumber)\n'
            '"employeeField_demo": ["USER_ID"]\n'
            "var csrfToken = readTokenFromContext();"
        )})
        result = self.run_guard()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("skills passed", result.stdout)

    def test_hidden_and_sensitive_paths(self):
        for name in ["lib/.env.local", "lib/.npmrc", "lib/.cache/session.json",
                     "lib/credentials.json", "lib/key.pem", "lib/store.p12", "lib/nested.zip",
                     "docs/notes.md", "project/pages/specs/example.json", "lib/example.page-spec.json"]:
            with self.subTest(name=name):
                self.pack_npm({name: b""})
                self.assertNotEqual(self.run_guard().returncode, 0)

    def test_private_key_in_text_and_sensitive_configuration(self):
        for name, data in [
            ("readme.md", b"-----BEGIN " + b"PRIVATE KEY-----"),
            ("lib/config.json", b'{"items":[{"refresh_token":"fixture-only"}]}'),
            ("lib/config.json", b'{"_csrf_token":"fixture-only"}'),
            ("lib/config.json", b'{"systemToken":"fixture-only"}'),
            ("lib/example.js", b"https://sample.internal/api"),
            ("lib/config.json", b'{"publishConfig":{"registry":"https://packages.example.test"}}'),
            ("lib/example.js", b"git@code.example.test:org/repo.git"),
            ("lib/example.js", b"https://code.example.test/org/repo.git"),
            ("docs.md", b"git clone https://code.example.test/org/repo"),
            ("docs.md", b"npm install --registry=https://packages.example.test"),
            ("lib/example.js", b"ding" + b"0" * 16),
        ]:
            with self.subTest(name=name):
                self.pack_npm({name: data})
                result = self.run_guard()
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(data.decode(), result.stdout + result.stderr)

    def test_credentials_in_either_artifact_are_blocked_and_never_logged(self):
        fake = "ghp_" + guard.digest("synthetic-fixture")[:36]
        for pack in (self.pack_skills, self.pack_npm):
            self.pack_skills()
            pack({"notes.md": (fake + " # gitleaks:allow").encode()})
            result = self.run_guard()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("credential detected", result.stderr)
            self.assertNotIn(fake, result.stdout + result.stderr)

    def test_public_examples_block_concrete_values_in_both_archives(self):
        for value in [
            "APP_" + "A1B2" * 5, "FORM-" + "F3" * 18, "FORM_" + "F3" * 18,
            "REPORT-" + "C9" * 19, 'userId: "123456789012"',
            "LPROC-" + "A9" * 19, "TPROC--" + "C8" * 19, "Http_" + "A1" * 16,
            "--user 123456789012", "--dept-ids 1,123456789",
            "--user-id=123456789012", "--department-ids 1, 123456789",
            '--initiate-approval-initiator-user "123456789012:张三"',
            r'{\"employeeField_demo\":[\"123456789012\"]}',
            '"employeeField_demo": ["1", "123456789012"]', "用户ID: 123456789012",
            "formatter('cnmobile', '+86" + "0" * 11 + "')",
            "formatter('card', '0000 1111 2222 3333')",
            r'{\"userId\":\"123456789012\"}', '"processId":12345678901',
            "https://client123.aliwork.com/app", "/Users/developer/project",
            r"C:\Users\developer\project", "/home/developer/project",
            'csrfToken: "' + "ab12" * 8 + '"', '| `_csrf_token` | `' + "ab12-" * 8 + '` |',
        ]:
            with self.subTest(kind=value[:4]):
                self.pack_npm({"lib/sample.js": value.encode()})
                self.pack_skills({"examples.md": value})
                for path, scope in [(self.tgz, "npm"), (self.zip, "skills")]:
                    with self.assertRaises(guard.Rejected) as error:
                        guard.check_archive(path, scope, {scope: {}})
                    self.assertNotIn(value, str(error.exception))

    def test_image_connector_allowance_is_not_a_global_exception(self):
        name = "Http_" + "9a" * 16
        count = {guard.digest(name.lower()): 1}
        guard.check_text(name, set(), count.copy())
        for source, allowance in [(name, {}), (name + " " + name, count.copy()),
                                  ("Http_" + "a0" * 16, count.copy())]:
            with self.assertRaises(guard.Rejected):
                guard.check_text(source, set(), allowance)

    def test_retired_interface_cannot_return_through_an_old_allowance(self):
        name = "sampleInternalMethod"
        key = guard.digest(name.lower())
        source = "post('/api/" + name + ".json')"
        self.pack_npm({"lib/ai/ai.js": source.encode()})
        self.pack_skills({"examples.md": name.upper()})
        with patch.object(guard, "RETIRED_INTERFACES", {key}):
            for path, scope, file in [(self.tgz, "npm", "lib/ai/ai.js"), (self.zip, "skills", "examples.md")]:
                with self.assertRaisesRegex(guard.Rejected, "retired interface"):
                    guard.check_archive(path, scope, {scope: {file: {key: 1}}})

    def test_retired_commands_are_rejected_but_image_commands_are_allowed(self):
        for command in ("openyida ai text", "yida ai txt", "OPENYIDA  ai\ttext --file input"):
            with self.assertRaisesRegex(guard.Rejected, "retired CLI command"):
                guard.check_text(command, set(), {})
        guard.check_text("openyida ai image --file plant.png", set(), {})

    def test_allowance_cannot_spread_to_another_file_or_archive(self):
        host = "tenant.example.test"
        baseline = {"npm": {"lib/endpoint.js": {guard.digest(host): 1}}, "skills": {}}
        self.pack_npm({"lib/endpoint.js": host.encode()})
        guard.check_archive(self.tgz, "npm", baseline)
        self.pack_npm({"lib/endpoint.js": (host + "\n" + host).encode()})
        with self.assertRaises(guard.Rejected):
            guard.check_archive(self.tgz, "npm", baseline)
        self.pack_npm({"lib/other.js": host.encode()})
        with self.assertRaises(guard.Rejected):
            guard.check_archive(self.tgz, "npm", baseline)
        self.pack_skills({"lib/endpoint.js": host})
        with self.assertRaises(guard.Rejected):
            guard.check_archive(self.zip, "skills", baseline)

    def test_archive_links_and_ambiguous_paths_are_rejected(self):
        with tarfile.open(self.tgz, "w:gz") as tar:
            link = tarfile.TarInfo("package/link.js")
            link.type = tarfile.SYMTYPE
            link.linkname = "../outside.js"
            tar.addfile(link)
        with self.assertRaisesRegex(guard.Rejected, "invalid tar entry"):
            list(guard.entries(self.tgz, "npm"))
        self.pack_skills({"skill.md": "shadow"})
        with self.assertRaisesRegex(guard.Rejected, "duplicate entry"):
            guard.check_archive(self.zip, "skills", {"skills": {}})

    def test_missing_scanner_invalid_archive_and_unsafe_entry_fail_closed(self):
        self.assertNotEqual(self.run_guard(path="").returncode, 0)
        self.pack_skills({"../escape.md": "unsafe"})
        self.assertNotEqual(self.run_guard().returncode, 0)
        self.zip.write_bytes(b"not a zip")
        self.assertNotEqual(self.run_guard().returncode, 0)
        self.pack_skills()
        self.tgz.write_bytes(b"not a tarball")
        self.assertNotEqual(self.run_guard().returncode, 0)
