#!/usr/bin/env bash
# Nonpublication qualification on one hosted runner; no tracked manifest edits.
set -euo pipefail
root="${RUNNER_TEMP:?}/native-build-benchmark"
mkdir -p "$root/evidence" "$root/cargo" "$root/npm"
export CARGO_HOME="$root/cargo"
export npm_config_cache="$root/npm"
# Keep rustup's installed cargo/rustc binaries on PATH; isolate Cargo registry and target.
export CARGO_TARGET_DIR="$PWD/desktop/src-tauri/target"
[[ ! -e "$CARGO_TARGET_DIR" ]] || { echo 'Unexpected preexisting target directory' >&2; exit 1; }
printf 'phase,elapsed_ms\n' > "$root/evidence/timings.csv"
measure(){
  local phase="$1" start end
  shift
  start=$(date +%s%3N)
  "$@"
  end=$(date +%s%3N)
  printf '%s,%s\n' "$phase" "$((end-start))" | tee -a "$root/evidence/timings.csv"
}
{ node --version; npm --version; rustc --version; cargo --version; uname -a; nproc; } > "$root/evidence/toolchain.txt"
measure icon_setup python -m pip install --quiet pillow
measure normalize_icons python scripts/build_icon_assets.py
cd desktop
measure resolve_npm npm install --package-lock-only --ignore-scripts --no-fund --no-audit
measure install_npm npm ci --no-fund --no-audit
npm audit --json > "$root/evidence/npm-audit.json"
cp package-lock.json "$root/evidence/package-lock.json"
measure prepare_web npm run prepare
measure export_icon python scripts/export-icon.py
measure native_icons npx --no-install tauri icon ../assets/marmalade-desktop-icon.png
measure resolve_cargo cargo generate-lockfile --manifest-path src-tauri/Cargo.toml
cp src-tauri/Cargo.lock "$root/evidence/Cargo.lock"
sha256sum package-lock.json src-tauri/Cargo.lock web/native-build-info.json > "$root/evidence/inputs.sha256"
cd ..
measure regression_test node tests/standalone-pip.test.mjs
cd desktop
for phase in cold warm; do
  # Tauri's documented separate build and bundle commands permit independent
  # measurements. Same two phases run for each cache condition.
  compile_native(){ timeout --kill-after=15s 1200s npx --no-install tauri build --no-bundle 2>&1 | tee "$root/evidence/$phase-compile.log"; }
  package_native(){ timeout --kill-after=15s 600s npx --no-install tauri bundle --bundles appimage 2>&1 | tee "$root/evidence/$phase-package.log"; }
  measure "${phase}_compile" compile_native
  sha256sum -c "$root/evidence/inputs.sha256"
  measure "${phase}_package" package_native
  sha256sum -c "$root/evidence/inputs.sha256"
  shopt -s nullglob
  files=(src-tauri/target/release/bundle/appimage/*.AppImage)
  [[ "${#files[@]}" == 1 && -s "${files[0]}" ]]
  file "${files[0]}" | tee "$root/evidence/$phase-package-type.txt"
  grep -q 'ELF' "$root/evidence/$phase-package-type.txt"
  sha256sum "${files[0]}" > "$root/evidence/$phase-package.sha256"
  stat -c '%s' "${files[0]}" > "$root/evidence/$phase-package-size.txt"
  # Remove only the produced installer so the warm build must bundle anew.
  if [[ "$phase" == cold ]]; then
    rm -- "${files[0]}"
  else
    mkdir -p "$root/package"
    cp -- "${files[0]}" "$root/package/"
  fi
done
git diff --exit-code -- package.json src-tauri/Cargo.toml
cat "$root/evidence/timings.csv"
echo 'PASS same-lock native cold/warm separate compile and package benchmark; installer byte equality not asserted'
