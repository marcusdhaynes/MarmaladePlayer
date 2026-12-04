"""CI-only package integrity check. Does not alter source or distribution ZIPs."""
import hashlib
import io
import json
import sys
from pathlib import Path
from zipfile import ZipFile

root, manifest_path = map(Path, sys.argv[1:])
targets = ("chrome", "edge", "brave", "opera", "vivaldi", "minternet", "firefox", "safari")
runtime = {"manifest.json", "background.js", "content.js", "library.html", "library.js"}
zips = {f"marmalade-library-{t}.zip" for t in targets}
outer = "marmalade-library-universal-direct-import.zip"
expected = zips | {outer, "Marmalade-Library.mext", "marmalade-library-firefox-unsigned.xpi"}
assert {p.name for p in root.iterdir()} == expected, "Unexpected package inventory"
def check_runtime(z):
    names = [i.filename for i in z.infolist() if not i.is_dir()]
    assert len(names) == len(set(names)) and set(names) == runtime
    assert z.testzip() is None
    m = json.loads(z.read("manifest.json"))
    assert m["manifest_version"] in (2, 3)
    assert sorted(m["permissions"]) == ["storage", "unlimitedStorage"]
    bg = m["background"]
    assert bg.get("service_worker") == "background.js" or bg.get("scripts") == ["background.js"]
    assert m["content_scripts"][0]["js"] == ["content.js"]
    return {n: z.read(n) for n in runtime}
for name in sorted(zips):
    with ZipFile(root/name) as z:
        check_runtime(z)
for alias, original in [("Marmalade-Library.mext", "marmalade-library-minternet.zip"), ("marmalade-library-firefox-unsigned.xpi", "marmalade-library-firefox.zip")]:
    assert (root/alias).read_bytes() == (root/original).read_bytes(), "Alias differs: "+alias
with ZipFile(root/outer) as z:
    names = [i.filename for i in z.infolist() if not i.is_dir()]
    assert len(names) == len(set(names))
    assert set(names) == runtime | {"DIRECT-IMPORT.txt"} | {"browser-packages/"+n for n in zips}
    assert z.testzip() is None
    with ZipFile(root/"Marmalade-Library.mext") as m:
        for n, data in check_runtime(m).items():
            assert z.read(n) == data, "Outer root differs: "+n
    for n in zips:
        data = z.read("browser-packages/"+n)
        assert data == (root/n).read_bytes(), "Nested package differs: "+n
        with ZipFile(io.BytesIO(data)) as nested:
            check_runtime(nested)
manifest_path.write_text("".join(f"{hashlib.sha256((root/n).read_bytes()).hexdigest()}  {n}\n" for n in sorted(expected)), encoding="utf-8")
print(f"PASS exact {len(expected)} extension packages, eight targets, aliases, nested ZIP bytes and permissions")
