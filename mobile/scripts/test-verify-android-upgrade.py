#!/usr/bin/env python3
"""Unit fixtures: the real APK inputs must additionally pass apksigner/aapt2."""
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("verify_android_upgrade", pathlib.Path(__file__).with_name("verify-android-upgrade.py"))
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)
PIN = "a" * 64


class UpgradePolicy(unittest.TestCase):
    def identity(self, **overrides):
        identity = dict(package=verify.PACKAGE, version=2, target=36, signer=PIN, debug=False)
        return tuple((identity | overrides).values())

    def test_strictly_newer_same_cert(self):
        self.assertFalse(verify.problems(self.identity(version=1), self.identity(), PIN))

    def test_duplicate_and_rollback(self):
        for version in (1, 2):
            self.assertTrue(any("not newer" in failure for failure in verify.problems(self.identity(), self.identity(version=version), PIN)))

    def test_rejects_debug_even_at_pinned_fingerprint(self):
        self.assertTrue(any("debug certificate" in failure for failure in verify.problems(self.identity(version=1), self.identity(debug=True), PIN)))

    def test_rejects_unauthorized_certificate_and_other_targets(self):
        failures = verify.problems(self.identity(version=1), self.identity(package="other.app", version=2_100_000_001, target=34, signer="b" * 64), PIN)
        for explanation in ("package", "release range", "pinned release signer", "changed", "target API"):
            self.assertTrue(any(explanation in failure for failure in failures), explanation)


if __name__ == "__main__":
    unittest.main()
