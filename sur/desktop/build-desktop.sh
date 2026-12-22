#!/usr/bin/env bash
set -uo pipefail
exec > >(tee /tmp/sur-desktop.log) 2>&1
set -ex
# Diagnostics: on failure emit a ::error:: annotation with error lines +
# tail of the log, so Windows/macOS failures are visible without raw logs
# (same pattern as sur/android/build-apk.sh).
sur_annotate(){ PYBIN=python3; "$PYBIN" --version >/dev/null 2>&1 || PYBIN=python; "$PYBIN" - "$1" <<'PYEOF'
import pathlib, sys
t = pathlib.Path(sys.argv[1]).read_text(errors='ignore')
lines = t.splitlines(); out = []
for i, ln in enumerate(lines):
    low = ln.lower()
    if ': error' in low or low.startswith('error') or 'error:' in low or 'error[' in low or 'failed' in low or 'panic' in low:
        out.extend(lines[i:i+3])
msg = ('\n'.join(out[:60]) + '\n--- tail ---\n' + '\n'.join(lines[-40:]))[:3800]
print('::error::' + msg.replace('%', '%25').replace(chr(13), '').replace(chr(10), '%0A'))
PYEOF
}
on_exit(){ c=$?; sleep 1; if [ $c -ne 0 ]; then sur_annotate /tmp/sur-desktop.log; fi; }
trap on_exit EXIT
cd "$(dirname "$0")/../.."
OS=$(uname -s)
mkdir -p sur/dist/bundle && tar -xzf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle
mkdir -p sur/desktop-tauri/bundled && cp -R sur/dist/bundle/interface/. sur/desktop-tauri/bundled/
cp sur/dist/bundle/bundled-release.json sur/desktop-tauri/bundled/
python3 -c "import base64,pathlib;p=pathlib.Path('sur/desktop-tauri/src-tauri/icons');(p/'icon.png').write_bytes(base64.b64decode((p/'icon.png.b64').read_text()))" || python -c "import base64,pathlib;p=pathlib.Path('sur/desktop-tauri/src-tauri/icons');(p/'icon.png').write_bytes(base64.b64decode((p/'icon.png.b64').read_text()))"
if [ "$OS" = Linux ]; then
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
fi
command -v cargo >/dev/null || { curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal; . "$HOME/.cargo/env"; }
rustc --version; node --version
cd sur/desktop-tauri
npm install --no-audit --no-fund
npx tauri icon src-tauri/icons/icon.png || true
npx tauri build --no-bundle
cd ../..
mkdir -p sur/desktop/dist
EXE=sur/desktop-tauri/src-tauri/target/release/marmaladeum-sur
[ -f "$EXE.exe" ] && EXE="$EXE.exe"
ls -l "$EXE"
case "$OS" in Linux) L=linux-x64;; Darwin) L=macos-$(uname -m);; *) L=windows-x64;; esac
D="sur/desktop/dist/Marmaladeum-$L-unsigned-portable"; mkdir -p "$D"
cp "$EXE" "$D/"; cp -R sur/desktop-tauri/bundled "$D/bundled"
printf 'Marmaladeum SUR container, unsigned CI build. Universal bundle bundled/; signed updates inside container.\n' > "$D/README.txt"
python3 -c "import shutil,sys;shutil.make_archive(sys.argv[1],'zip','sur/desktop/dist',sys.argv[2])" "$D" "$(basename $D)" || python -c "import shutil,sys;shutil.make_archive(sys.argv[1],'zip','sur/desktop/dist',sys.argv[2])" "$D" "$(basename $D)"
rm -rf "$D"; ls -l sur/desktop/dist/
# --- Artifact verification: green CI must mean the app is IN the zip. ---
# Zip entry names use '/' on every OS (zipfile), Windows included.
if python3 --version >/dev/null 2>&1; then PY=python3; else PY=python; fi
# MSYS_NO_PATHCONV: Git Bash on Windows rewrites '/bundled/...' args to
# 'C:/Program Files/Git/bundled/...', breaking the verify regexes.
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' "$PY" sur/tools/verify-artifact.py zip "$D.zip" --require '/marmaladeum-sur(\.exe)?$' --require '/bundled/index\.html$' --require '/bundled/bundled-release\.json$' --require '/bundled/sur-bridge\.js$' --forbid '/bundled/sw\.js$' --forbid '/bundled/desktop-native-window\.js$'
