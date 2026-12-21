#!/usr/bin/env python3
"""Fail CI when a SUR artifact does not actually contain the app.

Run #9 was green with a 9,709-byte iOS IPA: nothing checked the artifacts.
Every build script now ends by calling this and a miss exits 1.

  verify-artifact.py zip <archive> [--require REGEX]... [--forbid REGEX]...
      APK / IPA / portable desktop zip. Prints every entry with its
      uncompressed size. Each --require must match at least one NON-EMPTY
      file entry; each --forbid must match nothing.
  verify-artifact.py bundle <dir>
      Universal bundle dir: manifest parses, entrypoint + interface files
      present, news/sw.js absent, every manifest file's object exists with
      the recorded size and sha256, totals and bundled-release.json agree.
"""
import argparse
import hashlib
import json
import pathlib
import re
import sys
import zipfile

REQUIRED_BUNDLE_FILES = ['index.html']


def fail(problems):
    for problem in problems:
        print(f"VERIFY FAILED: {problem}", file=sys.stderr)
    return 1


def verify_zip(archive, require, forbid):
    path = pathlib.Path(archive)
    if not path.is_file():
        return fail([f"{archive} does not exist"])
    with zipfile.ZipFile(path) as zf:
        entries = [(i.filename, i.file_size) for i in zf.infolist() if not i.is_dir()]
    print(f"== {archive} ({path.stat().st_size:,} bytes, {len(entries)} files) ==")
    for name, size in sorted(entries):
        print(f"{size:>12,}  {name}")
    problems = []
    for pattern in require:
        matches = [(n, s) for n, s in entries if re.search(pattern, n)]
        if not matches:
            problems.append(f"{archive}: no entry matches required {pattern!r}")
        elif all(size == 0 for _, size in matches):
            problems.append(f"{archive}: required {pattern!r} matched only empty files "
                            f"{[n for n, _ in matches]}")
    for pattern in forbid:
        hits = [n for n, _ in entries if re.search(pattern, n)]
        if hits:
            problems.append(f"{archive}: forbidden {pattern!r} present: {hits}")
    if problems:
        return fail(problems)
    print(f"VERIFY OK: {archive}")
    return 0


def verify_bundle(directory):
    root = pathlib.Path(directory)
    manifest_path = next((root / n for n in ("stable.json", "stable.unsigned.json")
                          if (root / n).is_file()), None)
    if manifest_path is None:
        return fail([f"{directory}: no stable.json / stable.unsigned.json"])
    manifest = json.loads(manifest_path.read_text())
    stamp = json.loads((root / "bundled-release.json").read_text()) \
        if (root / "bundled-release.json").is_file() else None
    files = manifest.get("files", [])
    print(f"== {directory} ({manifest_path.name}, releaseId={manifest.get('releaseId')}, "
          f"build={manifest.get('buildNumber')}, {len(files)} files) ==")
    for entry in sorted(files, key=lambda f: f["path"]):
        print(f"{entry['sizeBytes']:>12,}  {entry['path']}  ({entry['kind']})")
    problems = []
    paths = [f["path"] for f in files]
    for needed in REQUIRED_BUNDLE_FILES:
        if needed not in paths:
            problems.append(f"manifest missing {needed}")
    if manifest.get("entrypoint") not in paths:
        problems.append(f"entrypoint {manifest.get('entrypoint')!r} not in manifest files")
    for p in paths:
        if p.startswith("news/") or p.endswith("stories.json") or p == "sw.js":
            problems.append(f"manifest must never contain {p}")
    if stamp is None:
        problems.append("bundled-release.json missing")
    elif (stamp.get("releaseId"), stamp.get("buildNumber")) != \
            (manifest.get("releaseId"), manifest.get("buildNumber")):
        problems.append(f"bundled-release.json {stamp} disagrees with manifest "
                        f"({manifest.get('releaseId')}, {manifest.get('buildNumber')})")
    total = 0
    for entry in files:
        total += entry["sizeBytes"]
        obj = root / "objects" / entry["sha256"]
        if not obj.is_file():
            problems.append(f"{entry['path']}: object {entry['sha256']} missing")
            continue
        data = obj.read_bytes()
        if len(data) != entry["sizeBytes"]:
            problems.append(f"{entry['path']}: object is {len(data)} bytes, "
                            f"manifest says {entry['sizeBytes']}")
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            problems.append(f"{entry['path']}: object sha256 does not match manifest")
        if entry["path"] in REQUIRED_BUNDLE_FILES and entry["sizeBytes"] == 0:
            problems.append(f"{entry['path']}: zero bytes in manifest")
    if manifest.get("totalSizeBytes") != total:
        problems.append(f"totalSizeBytes {manifest.get('totalSizeBytes')} != sum {total}")
    stray = [str(p.relative_to(root)) for p in root.rglob("stories.json")]
    if stray:
        problems.append(f"stories.json on disk in bundle: {stray}")
    if problems:
        return fail(problems)
    print(f"VERIFY OK: {directory} ({total:,} bytes of interface, all objects hash-checked)")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    z = sub.add_parser("zip")
    z.add_argument("archive")
    z.add_argument("--require", action="append", default=[])
    z.add_argument("--forbid", action="append", default=[])
    b = sub.add_parser("bundle")
    b.add_argument("directory")
    args = parser.parse_args()
    if args.mode == "zip":
        return verify_zip(args.archive, args.require, args.forbid)
    return verify_bundle(args.directory)


if __name__ == "__main__":
    sys.exit(main())
