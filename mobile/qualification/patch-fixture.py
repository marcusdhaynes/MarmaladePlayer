#!/usr/bin/env python3
# Only generated native Android rehearsal output is touched.
from pathlib import Path
from shutil import copyfile
from xml.etree import ElementTree as ET

root = Path("mobile/android/app/src/main")
manifest = root / "AndroidManifest.xml"
prefix = "http://schemas.android.com/apk/res/android"
ET.register_namespace("android", prefix)
def a(name):
    return "{" + prefix + "}" + name

if "app.marmaladeplayer.mobile.qualification" not in Path("mobile/android/app/build.gradle").read_text():
    raise SystemExit("Refusing to add test-only code to production package")
tree = ET.parse(manifest)
doc = tree.getroot()
app = doc.find("application")
if app.get(a("networkSecurityConfig")):
    raise SystemExit("Cannot override an existing network security config")
app.set(a("networkSecurityConfig"), "@xml/update_fixture_network")
for permission in ["REQUEST_INSTALL_PACKAGES", "UPDATE_PACKAGES_WITHOUT_USER_ACTION"]:
    ET.SubElement(doc, "uses-permission", {a("name"): "android.permission." + permission})
pkg = "app.marmaladeplayer.mobile.UpdateFixture"
ET.SubElement(app, "activity", {a("name"): pkg, a("exported"): "true"})
ET.SubElement(app, "service", {a("name"): pkg + "$UpgradeJob", a("exported"): "false", a("permission"): "android.permission.BIND_JOB_SERVICE"})
ET.SubElement(app, "receiver", {a("name"): pkg + "$Result", a("exported"): "false"})
tree.write(manifest, encoding="utf-8", xml_declaration=True)
xml = root / "res/xml"
xml.mkdir(exist_ok=True, parents=True)
(xml / "update_fixture_network.xml").write_text(
    '<network-security-config><base-config cleartextTrafficPermitted="false"/>'
    '<domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config>'
    '</network-security-config>\n'
)
copyfile("mobile/qualification/UpdateFixture.java", root / "java/app/marmaladeplayer/mobile/UpdateFixture.java")
