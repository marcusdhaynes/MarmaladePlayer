#!/usr/bin/env bash
set -euo pipefail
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

# Pack the factory bundle INTO the binary (include_bytes! in main.rs): the
# portable download is one file, no sibling bundled/ folder to lose.
if python3 -c "import tarfile" >/dev/null 2>&1; then PY=python3; else PY=python; fi
"$PY" - <<'PYEOF'
import tarfile, pathlib
src = pathlib.Path("sur/desktop-tauri/bundled")
names = sorted(str(p.relative_to(src)) for p in src.rglob("*") if p.is_file())
assert "index.html" in names and "bundled-release.json" in names, names[:20]
assert "sw.js" not in names, "service worker must not ship in container"
with tarfile.open("sur/desktop-tauri/factory.tar", "w", format=tarfile.GNU_FORMAT) as tar:
    for n in names:
        tar.add(src / n, arcname=n)
print("factory.tar packed:", len(names), "files")
PYEOF
cd sur/desktop-tauri
npm install --no-audit --no-fund
npx tauri icon src-tauri/icons/icon.png || true
npx tauri build --no-bundle
cd ../..
mkdir -p sur/desktop/dist
# SUR-REPUBLISH-FIX: resolve the built binary by Cargo bin name OR Tauri
# productName (cp failed when the hardcoded path did not exist).
REL=sur/desktop-tauri/src-tauri/target/release
EXE=""
for cand in "$REL/marmaladeum-sur" "$REL/marmaladeum-sur.exe" "$REL/Marmaladeum" "$REL/Marmaladeum.exe"; do
  [ -f "$cand" ] && { EXE="$cand"; break; }
done
if [ -z "$EXE" ]; then
  echo "::error::built binary not found in $REL (looked for marmaladeum-sur/Marmaladeum); contents:"
  ls -la "$REL" || true
  exit 1
fi
ls -l "$EXE"
case "$OS" in
  Linux) OUT="sur/desktop/dist/Marmaladeum-linux-x64-unsigned-portable";;
  Darwin) OUT="sur/desktop/dist/Marmaladeum-macos-$(uname -m)-unsigned-portable";;
  *) OUT="sur/desktop/dist/Marmaladeum-windows-x64-unsigned-portable.exe";;
esac
cp "$EXE" "$OUT"
# --- Artifact verification: single portable file, factory bundle embedded. ---
# Windows must be a real PE >1MB (not an empty/zip placeholder); every OS
# binary must be at least as large as the embedded factory.tar.
if python3 -c "import tarfile" >/dev/null 2>&1; then PY=python3; else PY=python; fi
MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*" "$PY" - "$OUT" "$OS" <<'PYEOF'
import pathlib, struct, sys
out, os_name = pathlib.Path(sys.argv[1]), sys.argv[2]
data = out.read_bytes()
factory = pathlib.Path("sur/desktop-tauri/factory.tar").stat().st_size
assert len(data) > 1_000_000, f"portable binary too small: {len(data)} bytes"
assert len(data) >= factory, f"factory bundle not embedded: exe={len(data)} factory.tar={factory}"
if os_name not in ("Linux", "Darwin"):
    assert data[:2] == b"MZ", "Windows portable is not a PE (no MZ header)"
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[pe_off:pe_off+4] == b"PE\0\0", "Windows portable has no PE signature"
    print(f"VERIFY OK: single Windows .exe portable, {len(data)} bytes, PE header, factory embedded")
else:
    print(f"VERIFY OK: single portable binary, {len(data)} bytes, factory embedded")
PYEOF
ls -l sur/desktop/dist/
echo "Unsigned (no Authenticode/notarization): SmartScreen/Gatekeeper may warn. Single file, factory bundle embedded, signed SUR updates in-container."
