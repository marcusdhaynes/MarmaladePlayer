#!/usr/bin/env bash
# Read-only current-run download contract shared by qualification and publication.
set -euo pipefail
mkdir -p dist/extension-packages
timeout --kill-after=5s 90s gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name marmalade-library-extensions-v0.2.0 --dir dist/extension-packages
timeout --kill-after=5s 60s gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name marmalade-library-extension-checksums --dir dist
python3 .github/scripts/ci-extension-verify.py dist/extension-packages "$RUNNER_TEMP/actual-checksums.txt"
cmp dist/extension-checksums.txt "$RUNNER_TEMP/actual-checksums.txt"
echo 'PASS downloaded exact eleven extension package hashes; no publication performed by verifier'
