# CI-only sourced helper: one classified retry, no trust bypass.
retry_network() {
  local deadline="$1" log rc pipeline
  shift
  log="$(mktemp)"
  if timeout --kill-after=10s "${deadline}s" "$@" 2>&1 | tee "$log"; then
    rm -f "$log"; return 0
  else
    pipeline=("${PIPESTATUS[@]}")
    rc=${pipeline[0]}
    if [[ "${pipeline[1]}" != 0 ]]; then rm -f "$log"; return 1; fi
  fi
  if grep -Eiq 'NO_PUBKEY|BADSIG|EXPKEYSIG|not signed|certificate verification failed|Hash Sum mismatch|authentication failed|unable to locate package|unsupported' "$log"; then
    rm -f "$log"; return "$rc"
  fi
  if [[ "$rc" == 124 ]] || grep -Eiq 'Temporary failure resolving|Connection timed out|Connection reset|Could not connect|ETIMEDOUT|ECONNRESET|HTTP (429|502|503|504)|[[:space:]](429|502|503|504) [A-Za-z]' "$log"; then
    echo "Transient setup failure (exit $rc); one bounded retry after jitter."
    rm -f "$log"
    sleep "$((5 + RANDOM % 6))"
    timeout --kill-after=10s 120s "$@"
  else
    rm -f "$log"; return "$rc"
  fi
}
