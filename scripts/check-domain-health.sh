#!/usr/bin/env bash
set -uo pipefail
domain=marmaladeum.com
base="https://$domain"
test_code=AAAAAAAAAAAA
fail=0
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo '::group::Public DNS snapshots'
for name in "$domain" "www.$domain"; do
  for resolver in 1.1.1.1 8.8.8.8; do
    for type in A AAAA HTTPS CNAME; do
      echo "=== $name $type @$resolver ==="
      if command -v dig >/dev/null; then
        dig +time=3 +tries=1 @"$resolver" "$name" "$type" +noall +answer +comments || true
      fi
    done
  done
done
if command -v dig >/dev/null; then dig +time=3 +tries=1 "$domain" NS +noall +answer || true; fi
echo '::endgroup::'
echo '::group::TLS certificate'
# Default trust store, hostname checks and SNI. Never bypass certificate errors.
if timeout 20 openssl s_client -connect "$domain:443" -servername "$domain" -verify_hostname "$domain" -verify_return_error </dev/null >"$tmp/tls" 2>&1; then
  openssl x509 -in "$tmp/tls" -noout -subject -issuer -dates || true
else
  cat "$tmp/tls"
  echo '::error::Public TLS certificate or handshake failed'
  fail=1
fi
echo '::endgroup::'
for path in / "/?host=$test_code" "/?room=$test_code"; do
  echo "Checking HTTPS navigation: $path"
  if ! curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 25 --retry 1 --output "$tmp/page" --write-out 'HTTP %{http_code} TLS verify %{ssl_verify_result} final %{url_effective}\n' "$base$path"; then
    echo "::error::HTTPS request failed: $path"
    fail=1
  elif ! grep -Fq 'id="dropZone"' "$tmp/page"; then
    echo "::error::Marmaladeum shell missing: $path"
    fail=1
  fi
done
chrome=$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)
if [[ -z "$chrome" ]]; then
  echo '::error::Chromium unavailable; browser verification cannot be completed'
  fail=1
else
  for path in / "/?host=$test_code" "/?room=$test_code"; do
    profile=$(mktemp -d "$tmp/chrome.XXXXXX")
    if ! timeout 45 "$chrome" --headless --no-sandbox --disable-dev-shm-usage --no-first-run --user-data-dir="$profile" --dump-dom --timeout=20000 "$base$path" >"$tmp/dom" 2>"$tmp/browser.log" || ! grep -Fq 'id="dropZone"' "$tmp/dom"; then
      grep -E 'ERR_[A-Z_]+|net_error|handshake' "$tmp/browser.log" | tail -20 || true
      echo "::error::Chromium did not load Marmaladeum: $path"
      fail=1
    fi
  done
fi
exit "$fail"
