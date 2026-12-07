#!/usr/bin/env python3
"""Verify a pair of real Android release APKs before enabling an update feed."""
import argparse
import re
import subprocess
import sys


PACKAGE = "app.marmaladeplayer.mobile"
MIN_TARGET_SDK = 35
MAX_VERSION = 2_100_000_000


def run(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.STDOUT)


def identity(path, apksigner, aapt2):
    signer = run(apksigner, "verify", "--print-certs", path)
    fingerprints = sorted({m.lower() for m in re.findall(
        r"^(?:V[1-4] )?Signer(?: #\d+)?:? certificate SHA-256 digest: ([a-f\d]{64})\s*$",
        signer, re.M | re.I,
    )})
    badging = run(aapt2, "dump", "badging", path)
    pkg = re.search(r"^package: name='([^']+)' versionCode='(\d+)'", badging, re.M)
    target = re.search(r"^targetSdkVersion:'(\d+)'$", badging, re.M)
    if len(fingerprints) != 1 or not pkg or not target:
        raise ValueError(f"{path}: unverifiable signer, identity or target API")
    return pkg[1], int(pkg[2]), int(target[1]), fingerprints[0].lower(), bool(
        re.search(r"^(?:V[1-4] )?Signer(?: #\d+)?:? certificate DN:.*\bCN\s*=\s*Android Debug\b", signer, re.M | re.I)
    )


def problems(previous, candidate, expected):
    failures = []
    for label, (package, version, target, signer, debug) in (("installed baseline", previous), ("candidate", candidate)):
        if package != PACKAGE:
            failures.append(f"{label}: expected package {PACKAGE}, got {package}")
        if not 1 <= version <= MAX_VERSION:
            failures.append(f"{label}: versionCode out of release range: {version}")
        if signer != expected:
            failures.append(f"{label}: APK signer does not match the pinned release signer")
        if debug:
            failures.append(f"{label}: CI debug certificate is not a release identity")
        if target < MIN_TARGET_SDK:
            failures.append(f"{label}: target API {target} is below {MIN_TARGET_SDK}")
    if previous[3] != candidate[3]:
        failures.append("APK signer changed; these builds cannot upgrade in place")
    if previous[1] >= candidate[1]:
        failures.append(f"candidate versionCode is not newer ({previous[1]} -> {candidate[1]})")
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apksigner", required=True)
    parser.add_argument("--aapt2", required=True)
    parser.add_argument("--cert-sha256", required=True, help="Approved release certificate fingerprint, obtained independently of the candidate APK")
    parser.add_argument("previous")
    parser.add_argument("candidate")
    args = parser.parse_args()
    expected = args.cert_sha256.lower().replace(":", "")
    if not re.fullmatch("[a-f0-9]{64}", expected):
        parser.error("--cert-sha256 must identify the approved release signer")
    try:
        previous, candidate = (identity(path, args.apksigner, args.aapt2) for path in (args.previous, args.candidate))
    except (OSError, subprocess.CalledProcessError, ValueError) as error:
        print(f"Verification failed: {error}", file=sys.stderr)
        return 1
    failures = problems(previous, candidate, expected)
    if failures:
        print("\n".join(failures), file=sys.stderr)
        return 1
    print(f"Qualified signed package pair: {PACKAGE} {previous[1]} -> {candidate[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
