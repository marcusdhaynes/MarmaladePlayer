#!/usr/bin/env python3
"""Verify an immutable release's downloaded files, then safely extract its web snapshot."""
import hashlib
import json
import sys
import tarfile
from pathlib import Path

manifest_path, downloads_path, restore_path = map(Path, sys.argv[1:])
manifest = json.loads(manifest_path.read_text())
expected = {asset["name"]: asset for asset in manifest["assets"]}
actual = {path.name: path for path in downloads_path.iterdir()}
if set(expected) != set(actual):
    raise SystemExit(f"Asset inventory mismatch: missing={set(expected)-set(actual)} unexpected={set(actual)-set(expected)}")
for name, asset in sorted(expected.items()):
    path = actual[name]
    if not path.is_file() or path.is_symlink() or path.stat().st_size != asset["size"]:
        raise SystemExit(f"Invalid asset size or type: {name}")
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != asset["sha256"]:
        raise SystemExit(f"SHA256 mismatch: {name}")
    print(f"PASS downloaded asset {name}: {asset['size']} bytes {digest}")
web = [path for name, path in actual.items() if name.startswith("Marmaladeum-Web-") and name.endswith(".tar.gz")]
if len(web) != 1:
    raise SystemExit("Expected exactly one web snapshot")
restore_path.mkdir(parents=True, exist_ok=False)
with tarfile.open(web[0], "r:gz") as archive:
    # Python 3.12+ data filter rejects unsafe paths, links and special files.
    archive.extractall(restore_path, filter="data")
print("PASS web archive safely extracted")
