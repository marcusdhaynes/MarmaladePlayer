#!/usr/bin/env bash
# Test-only observation; preserve exit code, assertions, workload and shaping.
set -euo pipefail
out="${RUNNER_TEMP:?}/mobile-quality-resources"
mkdir -p "$out"
{
  date -u
  nproc
  uname -srm
  free -m
  df -h "$RUNNER_TEMP"
  for f in /sys/fs/cgroup/cpu.max /sys/fs/cgroup/memory.max; do
    if [[ -r "$f" ]]; then printf '%s ' "$f"; cat "$f"; fi
  done
} > "$out/runner.txt"
(
  while true; do
    printf '\n%s\n' "$(date -u +%FT%TZ)"
    cat /proc/loadavg
    grep '^cpu ' /proc/stat
    grep -E '^(MemAvailable|SwapFree):' /proc/meminfo
    for f in /sys/fs/cgroup/cpu.stat /sys/fs/cgroup/memory.events /proc/pressure/cpu /proc/pressure/memory; do
      if [[ -r "$f" ]]; then printf '%s\n' "$f"; cat "$f"; fi
    done
    sleep 5
  done
) > "$out/resources.txt" &
sampler=$!
cleanup(){ kill "$sampler" 2>/dev/null || true; wait "$sampler" 2>/dev/null || true; }
trap cleanup EXIT
# Explicitly keep the original desktop/Android/iPhone sequence and assertions.
export MOB_KINDS=desktop,android,iphone
unset MOB_NO_ASSERT
node tests/mobile-guest-quality.mjs
