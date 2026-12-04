#!/usr/bin/env bash
# Generate a candidate lock without changing the checkout or running package scripts.
# This qualifies npm dependency resolution only, not native compilation or signing.
set -euo pipefail
component="${1:?desktop or mobile}"
case "$component" in desktop|mobile) ;; *) exit 2;; esac
root="${RUNNER_TEMP:?}/npm-qualification-$component"
mkdir -p "$root/work" "$root/evidence" "$root/cache"
cp "$component/package.json" "$root/work/package.json"
if [[ -f "$component/package-lock.json" ]]; then cp "$component/package-lock.json" "$root/work/package-lock.json"; fi
cd "$root/work"
export npm_config_cache="$root/cache"
export npm_config_registry=https://registry.npmjs.org/
export npm_config_fetch_retries=2
export npm_config_fetch_timeout=30000
node --version | tee "$root/evidence/node-version.txt"
npm --version | tee "$root/evidence/npm-version.txt"
# Resolve with a separate cache so the cold install below starts empty.
timeout --kill-after=5s 180s npm install --package-lock-only --ignore-scripts --no-fund --no-audit --cache "$root/resolve-cache"
cp package-lock.json "$root/evidence/package-lock.json"
cp package.json "$root/evidence/package.json"
sha256sum package-lock.json | tee "$root/evidence/lock.sha256"
printf 'phase,elapsed_ms\n' > "$root/evidence/timings.csv"
for phase in cold warm; do
  rm -rf node_modules
  start="$(date +%s%3N)"
  timeout --kill-after=5s 180s npm ci --ignore-scripts --no-fund --no-audit
  end="$(date +%s%3N)"
  printf '%s,%s\n' "$phase" "$((end-start))" | tee -a "$root/evidence/timings.csv"
  sha256sum -c "$root/evidence/lock.sha256"
  npm ls --all --json > "$root/evidence/tree-$phase.json"
done
cmp "$root/evidence/tree-cold.json" "$root/evidence/tree-warm.json"
echo "PASS identical cold/warm npm dependency tree and unchanged lockfile: $component"
cat "$root/evidence/timings.csv"
# Collect vulnerability findings separately without silently overriding the audit exit.
set +e
timeout --kill-after=5s 60s npm audit --json > "$root/evidence/npm-audit.json"
audit_status=$?
set -e
printf '%s\n' "$audit_status" | tee "$root/evidence/npm-audit-exit.txt"
# An audit failure must remain visible, but keep the lock evidence available.
if [[ "$audit_status" != 0 ]]; then echo "::warning::npm audit returned $audit_status; inspect retained report before approving candidate."; fi
# Print a concise audit inventory, without exposing any registry credentials.
node --input-type=module - "$root/evidence/npm-audit.json" <<'NODE'
import {readFileSync} from 'node:fs';
const a=JSON.parse(readFileSync(process.argv[2],'utf8'));
console.log('AUDIT COUNTS',JSON.stringify(a.metadata?.vulnerabilities??{}));
for(const [name,v] of Object.entries(a.vulnerabilities??{}))console.log('AUDIT FINDING',JSON.stringify({name,severity:v.severity,range:v.range,fixAvailable:v.fixAvailable}));
NODE
