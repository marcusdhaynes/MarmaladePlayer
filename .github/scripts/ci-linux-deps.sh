#!/usr/bin/env bash
# CI-only helper. Keep Ubuntu's configured signed repositories and verification.
set -euo pipefail
mode="${1:?expected browsers or packages}"
shift
if (($# == 0)); then echo "No dependencies specified" >&2; exit 2; fi
case "$mode" in
  browsers) for value in "$@"; do case "$value" in chromium|firefox|webkit) ;; *) echo "Unsupported browser: $value" >&2; exit 2;; esac; done;;
  packages) for value in "$@"; do case "$value" in ffmpeg|iproute2) ;; *) echo "Unsupported package: $value" >&2; exit 2;; esac; done;;
  *) echo "Unsupported mode: $mode" >&2; exit 2;;
esac
# APT's built-in retry handles transient transport failures, not test failures.
# Do not disable signature, certificate, or repository validation.
conf="$(mktemp)"
trap 'rm -f "$conf"' EXIT
cat > "$conf" <<'APT'
Acquire::Retries "2";
Acquire::http::Timeout "15";
Acquire::https::Timeout "15";
APT
sudo install -m 0644 "$conf" /etc/apt/apt.conf.d/99marmalade-ci-network
if [[ "$mode" == browsers ]]; then
  # Includes package installation performed internally by Playwright.
  # Separate browser download from OS installation so a transient APT
  # failure does not repeat successful browser downloads. Retry only a
  # recognized transport failure or deadline; never retry trust failures.
  retry_network() {
    local deadline="$1" log rc
    shift
    log="$(mktemp)"
    if timeout --kill-after=10s "${deadline}s" "$@" 2>&1 | tee "$log"; then
      rm -f "$log"; return 0
    else
      rc=${PIPESTATUS[0]}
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
  retry_network 180 npx playwright install "$@"
  retry_network 240 npx playwright install-deps "$@"
else
  missing=()
  for package in "$@"; do
    status="$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null || true)"
    if [[ "$status" != 'install ok installed' ]]; then missing+=("$package"); fi
  done
  if ((${#missing[@]})); then
    timeout --kill-after=10s 90s sudo apt-get update -qq -o APT::Update::Error-Mode=any
    timeout --kill-after=10s 120s sudo apt-get install -y -qq "${missing[@]}"
  else
    echo "Requested packages already installed; skipping redundant apt network operations."
  fi
  # Never accept an installed package whose required executable is unusable.
  for package in "$@"; do
    case "$package" in
      ffmpeg) ffmpeg -version; ffmpeg -hide_banner -encoders ;;
      iproute2) ip -Version; tc -Version ;;
    esac
  done
fi
