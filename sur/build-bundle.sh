#!/usr/bin/env bash
set -euo pipefail; cd "$(dirname "$0")/.."
node --version; node --test sur/tests/sur.test.mjs sur/tests/bridge.test.mjs
bash sur/prepare.sh
# Secret scan the exact interface that ships (builder also refuses
# secret-shaped content per file). No signing secrets in this job's env.
python3 sur/tools/secret-scan.py sur/dist/interface .
rm -rf sur/dist/bundle && mkdir -p sur/dist/bundle
node sur/tools/build-bundle.mjs --src sur/dist/interface --out sur/dist/bundle --version 1.0.0 --build "${GITHUB_RUN_NUMBER:-1}" --created "$(date -u +%FT%TZ)" --blob-base https://marcusdhaynes.github.io/MarmaladePlayer/sur/objects/
python3 sur/tools/verify-artifact.py bundle sur/dist/bundle
grep -q '"sur-bridge.js"' sur/dist/bundle/stable*.json
# containers need interface too (bundled fallback) - same tarball
cp -R sur/dist/interface sur/dist/bundle/interface
tar -czf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle .
ls -l sur/dist/sur-bundle.tar.gz && cat sur/dist/bundle/bundled-release.json
