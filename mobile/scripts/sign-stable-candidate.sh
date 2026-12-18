#!/usr/bin/env bash
set -euo pipefail
[[ ${1:?version} =~ ^[1-9][0-9]{0,8}$ ]]; v=$1
src=${2:?source}; out=${3:?APK output}
[[ "${ANDROID_CERT_SHA256:?expected cert}" =~ ^[a-fA-F0-9]{64}$ ]]
[[ -r "${ANDROID_KEYSTORE:?private signing input}" ]]
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Android SDK missing}}"
tools="$(find "$sdk/build-tools" -type f -name apksigner | sort -V | tail -n1 | xargs dirname)"
"$tools/apksigner" sign --ks "$ANDROID_KEYSTORE" --ks-key-alias "${ANDROID_KEY_ALIAS:?signing alias}" --ks-pass env:ANDROID_KS_PASS --key-pass env:ANDROID_KEY_PASS --out "$out" "$src"
cert_report="$("$tools/apksigner" verify --print-certs "$out")"
# Newer apksigner may show a scheme or platform qualifier before "certificate".
# Require exactly one unique public certificate digest across every report line.
printf '%s\n' "$cert_report"
digest="$(printf '%s\n' "$cert_report" | sed -nE 's/.*[Cc]ertificate SHA-256 digest:[[:space:]]*([0-9A-Fa-f]{64})[[:space:]]*$/\1/p' | tr '[:upper:]' '[:lower:]' | sort -u)"
[[ "$digest" = "${ANDROID_CERT_SHA256,,}" ]] || { rm -f "$out"; echo 'Unexpected signing identity' >&2; exit 1; }
"$tools/aapt" dump badging "$out" | grep -F "package: name='app.marmaladeplayer.mobile.stable' versionCode='$v'"
! "$tools/aapt" dump permissions "$out" | grep -E 'REQUEST_INSTALL_PACKAGES|UPDATE_PACKAGES_WITHOUT_USER_ACTION'
sha256sum "$out"
