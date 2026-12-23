#!/usr/bin/env bash
# SUR container release publisher.
#
# Publishes CI container artifacts as a pinned-tag GitHub Release using the
# gh CLI. This is the publish route because the GitHub MCP connector has no
# create-release / artifact-download tool and unauthenticated artifact-zip
# API calls return 401. Inside GitHub Actions the workflow GITHUB_TOKEN
# (permissions: contents: write, actions: write) is enough; locally export
# GH_TOKEN/GITHUB_TOKEN with contents:write (+ actions:read to download a
# run's artifacts, actions:write only for --rebuild).
#
# Sources (exactly one; default = latest successful SUR containers run):
#   --artifacts-dir DIR   already-downloaded artifacts (one subdir per
#                         artifact, as actions/download-artifact and
#                         `gh run download` both produce; flat files OK)
#   --run-id ID           download artifacts from that Actions run
#   --latest              latest successful sur-matrix.yml run on --target
#   --rebuild             dispatch sur-matrix.yml on --target, wait, download
#
# The tag is pinned (default sur-v0.1.0): first publish creates tag+release
# at --target; later publishes upload --clobber into the same release and
# refresh the notes. The tag itself is never moved.
#
# Assets are renamed <App>-<tag>-<platform>[-unsigned].<ext>, plus
# SHA256SUMS. Platform binaries are UNSIGNED unless --signed-android is
# passed (Pheme Android only, at time of writing). The universal bundle is
# named neutrally: its SUR manifest is signed only if the signing secret
# was provisioned in the source run; the notes say to verify the manifest.
set -euo pipefail

TAG="sur-v0.1.0"
APP="${SUR_APP_NAME:-}"
REPO="${GITHUB_REPOSITORY:-}"
TARGET="sur-containers"
ARTIFACTS_DIR=""
RUN_ID=""
MODE=""
SIGNED_ANDROID="${SUR_ANDROID_SIGNED:-0}"
PRERELEASE=1
DRY_RUN=0
OUT_DIR=""
WORKFLOW="sur-matrix.yml"

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --app NAME            app display name for asset names (default: repo name)
  --repo OWNER/REPO     default: $GITHUB_REPOSITORY
  --tag TAG             pinned release tag (default: sur-v0.1.0)
  --target REF          branch/commit the tag is created from on first
                        publish; also the branch --latest/--rebuild use
                        (default: sur-containers)
  --artifacts-dir DIR   publish already-downloaded artifacts
  --run-id ID           download artifacts from this Actions run
  --latest              latest successful SUR containers run on --target
  --rebuild             dispatch + wait for a fresh SUR containers run
  --signed-android      label the Android asset signed (Pheme only)
  --no-prerelease       do not mark the release as a prerelease
  --out-dir DIR         staging dir for renamed assets (default: temp dir)
  --dry-run             rename + checksum + notes only; no gh writes
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --app) APP="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --tag) TAG="$2"; shift 2 ;;
    --target) TARGET="$2"; shift 2 ;;
    --artifacts-dir) ARTIFACTS_DIR="$2"; MODE="dir"; shift 2 ;;
    # --run-id with --artifacts-dir only records provenance for the notes.
    --run-id) RUN_ID="$2"; [ -n "$MODE" ] || MODE="run"; shift 2 ;;
    --latest) MODE="latest"; shift ;;
    --rebuild) MODE="rebuild"; shift ;;
    --signed-android) SIGNED_ANDROID=1; shift ;;
    --no-prerelease) PRERELEASE=0; shift ;;
    --out-dir) OUT_DIR="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

[ -n "$MODE" ] || MODE="latest"
if [ -z "$REPO" ]; then
  echo "error: --repo OWNER/REPO or \$GITHUB_REPOSITORY is required" >&2; exit 2
fi
[ -n "$APP" ] || APP="${REPO##*/}"
# Asset names must be URL-safe and stable: keep [A-Za-z0-9._-], fold the rest.
APP_SAFE="$(printf '%s' "$APP" | tr -cs 'A-Za-z0-9._-' '-' | sed 's/^-//;s/-$//')"
[ -n "$APP_SAFE" ] || { echo "error: empty app name" >&2; exit 2; }

export GH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
if [ "$DRY_RUN" -eq 0 ] || [ "$MODE" != "dir" ]; then
  command -v gh >/dev/null || { echo "error: gh CLI not found" >&2; exit 2; }
  [ -n "$GH_TOKEN" ] || { echo "error: GH_TOKEN/GITHUB_TOKEN is required" >&2; exit 2; }
fi

TMP=""
cleanup() { [ -n "$TMP" ] && rm -rf "$TMP"; }
trap cleanup EXIT
TMP="$(mktemp -d)"
[ -n "$OUT_DIR" ] || OUT_DIR="$TMP/release"
mkdir -p "$OUT_DIR"

# --- obtain artifacts -------------------------------------------------------
if [ "$MODE" = "rebuild" ]; then
  command -v jq >/dev/null || { echo "error: jq required for --rebuild" >&2; exit 2; }
  START_EPOCH="$(date -u +%s)"
  echo "dispatching $WORKFLOW on $TARGET in $REPO"
  gh workflow run "$WORKFLOW" --repo "$REPO" --ref "$TARGET"
  RUN_ID=""
  for _ in $(seq 1 30); do
    RUN_ID="$(gh run list --repo "$REPO" --workflow "$WORKFLOW" --branch "$TARGET" \
      --event workflow_dispatch --limit 5 \
      --json databaseId,createdAt \
      --jq "[.[] | select((.createdAt | fromdateiso8601) >= ($START_EPOCH - 120))] | sort_by(.createdAt) | last | .databaseId // empty")"
    [ -n "$RUN_ID" ] && break
    sleep 10
  done
  [ -n "$RUN_ID" ] || { echo "error: dispatched run never appeared" >&2; exit 1; }
  echo "waiting for run $RUN_ID"
  # SUR-REPUBLISH-FIX: no --exit-status: optional macOS/iOS jobs may
  # fail without blocking; required artifacts are gated below.
  gh run watch "$RUN_ID" --repo "$REPO" --interval 20 || true
  MODE="run"
fi
if [ "$MODE" = "latest" ]; then
  RUN_ID="$(gh run list --repo "$REPO" --workflow "$WORKFLOW" --branch "$TARGET" \
    --status success --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  if [ -z "$RUN_ID" ]; then
    # SUR-REPUBLISH-FIX: optional macOS/iOS failure => no "successful" run;
    # take latest completed run, required-artifact gate below decides.
    RUN_ID="$(gh run list --repo "$REPO" --workflow "$WORKFLOW" --branch "$TARGET" \
      --status completed --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  fi
  [ -n "$RUN_ID" ] || { echo "error: no completed $WORKFLOW run on $TARGET" >&2; exit 1; }
  echo "latest successful run: $RUN_ID"
  MODE="run"
fi
if [ "$MODE" = "run" ]; then
  ARTIFACTS_DIR="$TMP/artifacts"
  mkdir -p "$ARTIFACTS_DIR"
  gh run download "$RUN_ID" --repo "$REPO" --dir "$ARTIFACTS_DIR"
fi
[ -d "$ARTIFACTS_DIR" ] || { echo "error: artifacts dir not found: $ARTIFACTS_DIR" >&2; exit 2; }

# --- rename -----------------------------------------------------------------
# Artifact name -> platform label. Handles both naming schemes in use:
#   sur-bundle, sur-android-apk, sur-linux, sur-macos, sur-windows,
#   sur-ios-unsigned, universal-bundle, pheme-android-unsigned,
#   pheme-windows-x64-unsigned, pheme-macos-silicon-unsigned, ...
platform_of() {
  local n="$1"
  n="$(printf '%s' "$n" | tr 'A-Z' 'a-z')"
  n="${n#sur-}"
  n="${n#${APP_SAFE,,}-}" 2>/dev/null || true
  n="${n%-unsigned}"
  n="${n%-apk}"
  [ "$n" = "universal-bundle" ] && n="bundle"
  printf '%s' "$n"
}

# Signing label for a platform. Only Android can be signed, and only when
# the caller asserts it (--signed-android); everything else is unsigned.
# The bundle gets no filename label; the notes explain manifest signing.
label_of() {
  case "$1" in
    bundle) printf '' ;;
    android) [ "$SIGNED_ANDROID" = "1" ] && printf '' || printf -- '-unsigned' ;;
    *) printf -- '-unsigned' ;;
  esac
}

ext_of() { # preserve double extensions like .tar.gz
  # Directory names (including mktemp paths) may contain a period.
  # Determine the extension from the basename only.
  local name="${1##*/}"
  case "$name" in
    *.tar.gz) printf '.tar.gz' ;;
    *.tar.xz) printf '.tar.xz' ;;
    *.tar.bz2) printf '.tar.bz2' ;;
    *.*) printf '.%s' "${name##*.}" ;;
    *) printf '' ;;
  esac
}

ASSETS=()
ROWS=()
shopt -s nullglob
entries=("$ARTIFACTS_DIR"/*)
[ "${#entries[@]}" -gt 0 ] || { echo "error: no artifacts in $ARTIFACTS_DIR" >&2; exit 1; }
for entry in "${entries[@]}"; do
  base="$(basename "$entry")"
  if [ -d "$entry" ]; then
    platform="$(platform_of "$base")"
    mapfile -t files < <(find "$entry" -type f | sort)
    [ "${#files[@]}" -gt 0 ] || { echo "warn: empty artifact $base, skipping" >&2; continue; }
    label="$(label_of "$platform")"
    if [ "${#files[@]}" -eq 1 ]; then
      dest="$OUT_DIR/${APP_SAFE}-${TAG}-${platform}${label}$(ext_of "${files[0]}")"
      cp "${files[0]}" "$dest"
    else
      # Multi-file artifact (desktop bundle dir, Pheme universal bundle):
      # ship as one zip per platform so each download is a single click.
      dest="$OUT_DIR/${APP_SAFE}-${TAG}-${platform}${label}.zip"
      (cd "$entry" && zip -qr "$dest" .)
    fi
  else
    # Flat file: derive platform from the filename stem.
    stem="${base%.*}"; [ "$stem" != "$base" ] || stem="$base"
    platform="$(platform_of "$stem")"
    label="$(label_of "$platform")"
    dest="$OUT_DIR/${APP_SAFE}-${TAG}-${platform}${label}$(ext_of "$base")"
    cp "$entry" "$dest"
  fi
  ASSETS+=("$dest")
  case "$platform" in
    bundle) signing="see manifest (signed only if SUR secret was provisioned in source run)" ;;
    android) [ "$SIGNED_ANDROID" = "1" ] && signing="signed" || signing="unsigned" ;;
    *) signing="unsigned" ;;
  esac
  ROWS+=("| $(basename "$dest") | $platform | $signing |")
  echo "asset: $(basename "$dest")"
done
[ "${#ASSETS[@]}" -gt 0 ] || { echo "error: nothing to publish" >&2; exit 1; }


# --- required-assets gate (SUR-REPUBLISH-FIX): macOS/iOS are optional and
# their absence/failure never blocks publish; signed Android APK, single
# Windows .exe and the universal bundle are required. ---
have_android=0; have_windows=0; have_bundle=0
for dest in "${ASSETS[@]}"; do
  case "$(basename "$dest")" in
    *-android.apk) have_android=1 ;;
    *-windows*.exe) have_windows=1 ;;
    *-bundle.tar.gz|*-bundle.zip) have_bundle=1 ;;
  esac
done
[ "$SIGNED_ANDROID" = "1" ] || { echo "error: signed_android required (unsigned APKs do not install)" >&2; exit 1; }
[ "$have_android" = "1" ] || { echo "error: required signed Android APK asset missing; refusing to publish" >&2; exit 1; }
[ "$have_windows" = "1" ] || { echo "error: required single Windows .exe asset missing; refusing to publish" >&2; exit 1; }
[ "$have_bundle" = "1" ] || { echo "error: required universal bundle asset missing; refusing to publish" >&2; exit 1; }
echo "required assets present (signed android + windows exe + bundle); macOS/iOS optional"

# --- installability gates: never publish an uninstallable asset again ---
for dest in "${ASSETS[@]}"; do
  case "$(basename "$dest")" in
    *-android-unsigned.apk|*-android.apk.zip)
      echo "error: refusing to publish unsigned/zipped Android asset: $dest" >&2; exit 1;;
    *-windows*.zip)
      echo "error: refusing to publish zipped Windows asset (must be single .exe): $dest" >&2; exit 1;;
    *-windows*.exe)
      sz=$(stat -c%s "$dest" 2>/dev/null || stat -f%z "$dest")
      [ "$sz" -gt 1000000 ] || { echo "error: Windows .exe too small ($sz bytes): $dest" >&2; exit 1; }
      head -c2 "$dest" | grep -q '^MZ' || { echo "error: Windows asset is not a PE: $dest" >&2; exit 1; };;
  esac
done

# --- checksums + notes --------------------------------------------------------
(cd "$OUT_DIR" && sha256sum -- "${ASSETS[@]##*/}" > SHA256SUMS && sha256sum -c SHA256SUMS)

NOTES="$TMP/release-notes.md"
{
  echo "# $APP SUR containers $TAG"
  echo
  echo "Thin SUR containers for $APP: the container is the only device-unique"
  echo "piece; it pulls one uniform bundle and updates in-container."
  echo "Web/main are untouched by this release."
  echo
  if [ -n "$RUN_ID" ]; then
    echo "Source CI run: https://github.com/$REPO/actions/runs/$RUN_ID"
  fi
  echo "Tag: \`$TAG\` (pinned; assets may be refreshed under the same tag)"
  echo "Target ref: \`$TARGET\`"
  echo "Published: $(date -u '+%Y-%m-%d %H:%M UTC')"
  echo
  echo "| Asset | Platform | Signing |"
  echo "|---|---|---|"
  printf '%s\n' "${ROWS[@]}"
  echo
  echo "## Signing — read before installing"
  echo
  if [ "$SIGNED_ANDROID" = "1" ]; then
    echo "- Android APK: **signed**."
  else
    echo "- Android APK: **unsigned** — WILL NOT INSTALL; do not publish"
    echo "  signed with the app's permanent keystore."
  fi
  echo "- Windows/macOS/Linux/iOS assets: **unsigned** (no Authenticode, no"
  echo "  Apple notarization; iOS IPA is unsigned and not directly installable)."
  echo "  Expect SmartScreen/Gatekeeper warnings."
  echo "- Universal bundle: SUR manifest is signed only if the signing secret"
  echo "  was provisioned in the source run; containers verify the pinned key"
  echo "  and refuse unsigned/wrongly signed updates."
  echo
  echo "## Verify"
  echo
  echo '```sh'
  echo "sha256sum -c SHA256SUMS"
  echo '```'
} > "$NOTES"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "--- dry run: would publish to $REPO tag $TAG (target $TARGET, prerelease=$PRERELEASE)"
  ls -l "$OUT_DIR"
  echo "--- SHA256SUMS"; cat "$OUT_DIR/SHA256SUMS"
  echo "--- notes"; cat "$NOTES"
  exit 0
fi

# --- create or refresh the pinned-tag release ---------------------------------
UPLOAD=("${ASSETS[@]}" "$OUT_DIR/SHA256SUMS")
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "release $TAG exists; refreshing assets (tag not moved)"
  gh release upload "$TAG" "${UPLOAD[@]}" --repo "$REPO" --clobber
  gh release edit "$TAG" --repo "$REPO" \
    --title "$APP SUR containers $TAG" --notes-file "$NOTES" \
    $([ "$PRERELEASE" -eq 1 ] && echo --prerelease || echo --prerelease=false)
else
  echo "creating release $TAG from $TARGET"
  gh release create "$TAG" "${UPLOAD[@]}" --repo "$REPO" \
    --target "$TARGET" \
    --title "$APP SUR containers $TAG" --notes-file "$NOTES" \
    $([ "$PRERELEASE" -eq 1 ] && echo --prerelease)
fi
gh release view "$TAG" --repo "$REPO" --json url,tagName,isPrerelease \
  --jq '"published: \(.url) tag=\(.tagName) prerelease=\(.isPrerelease)"'
