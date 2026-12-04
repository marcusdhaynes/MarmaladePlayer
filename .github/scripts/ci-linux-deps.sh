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
source "$(dirname "${BASH_SOURCE[0]}")/ci-network-retry.sh"
if [[ "$mode" == browsers ]]; then
  # Includes package installation performed internally by Playwright.
  # Separate browser download from OS installation so a transient APT
  # failure does not repeat successful browser downloads. Retry only a
  # recognized transport failure or deadline; never retry trust failures.
  retry_network 180 npx playwright install "$@"
  retry_network 240 npx playwright install-deps "$@"
else
  missing=()
  for package in "$@"; do
    status="$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null || true)"
    if [[ "$status" != 'install ok installed' ]]; then missing+=("$package"); fi
  done
  if ((${#missing[@]})); then
    retry_network 90 sudo apt-get update -o APT::Update::Error-Mode=any
    # Network acquisition is independently retryable; do not blindly retry
    # an interrupted dpkg transaction. APT still validates signed metadata
    # and archive hashes before installation.
    retry_network 150 sudo apt-get install --download-only -y "${missing[@]}"
    timeout --kill-after=10s 120s sudo apt-get install --no-download -y "${missing[@]}"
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
