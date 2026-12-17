#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "Validation runtime: Node $(node --version), npm $(npm --version)"

if [ -z "${npm_config_cache:-}" ]; then
  npm_config_cache="$(mktemp -d "${TMPDIR:-/tmp}/openyida-npm-cache-XXXXXX")"
  export npm_config_cache
  trap 'rm -rf "$npm_config_cache"' EXIT
fi

echo "=== Step 1: Install dependencies ==="
npm ci --ignore-scripts
npm run setup:code-app

echo ""
echo "=== Step 2: Validate project structure ==="
npm run check:structure

echo ""
echo "=== Step 3: Validate skills ==="
npm run check:skills
npm run check:themes

echo ""
echo "=== Step 4: Validate command manifest ==="
npm run check:commands

echo ""
echo "=== Step 5: Validate generated command docs ==="
npm run check:docs

echo ""
echo "=== Validate current version release notes ==="
npm run check:changelog

echo ""
echo "=== Step 6: Validate i18n locale parity (ratchet) ==="
npm run check:i18n

echo ""
echo "=== Step 7: Check JavaScript syntax ==="
npm run check:syntax

echo ""
echo "=== Step 8: Run lint ==="
npm run lint

echo ""
echo "=== Step 9: Scan cross-platform release risks ==="
npm run check:release-risks

echo ""
echo "=== Step 10: Validate npm package size budget ==="
npm run check:package-size

echo ""
echo "=== Step 11: Validate npm package contents ==="
npm run check:package

echo ""
echo "=== Step 12: Run tests ==="
# Reclaim discarded Jest/Babel VM contexts after each suite in the serial run.
# Without exposed GC, the combined suites can exhaust Node's default heap.
node --expose-gc node_modules/jest/bin/jest.js --runInBand --logHeapUsage

echo ""
echo "=== All checks passed! ==="
