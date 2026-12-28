#!/usr/bin/env python3
"""Tests for what goes into the WinTAK package. Needs no WinTAK, no SDK and no build.

    python .github/scripts/test_wpk.py

Runs the real build-wpk.py with the manifest of both WinTAK folders on stand-in DLLs (a few bytes each, in a
temporary folder), then the real check_wpk.py on the result.
"""

import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHECK = ROOT / ".github/scripts/check_wpk.py"
TREES = ("WinTAK5.6", "WinTAK5.7")
SHARED = ROOT / "WinTAK5.6"  # 5.7 has no script or icons of its own
sys.path.insert(0, str(CHECK.parent))
import check_wpk  # noqa: E402


def run(script, *args):
    return subprocess.run([sys.executable, str(script), *map(str, args)], capture_output=True, text=True)


class PackageContents(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        self.wpk = self.dir / "out.wpk"

    def build(self, tree, *dlls):
        out = self.dir / tree
        out.mkdir()
        for name in dlls:
            (out / name).write_bytes(b"stand-in")
        return run(SHARED / "build-wpk.py", "1.2.3", "9.9.9.9", out / "FeatureLink.dll",
                   SHARED / "Assets", self.wpk, "--manifest", ROOT / tree / "MANIFEST.xml")

    def package(self, *names, content=b"stand-in"):
        with zipfile.ZipFile(self.wpk, "w") as z:
            for name in names:
                z.writestr(name, content)
        return run(CHECK, self.wpk)

    def test_package_holds_everything_the_plugin_needs(self):
        for tree in TREES:
            with self.subTest(tree):
                result = self.build(tree, "FeatureLink.dll", "Newtonsoft.Json.dll", "WinTak.Common.dll", "Prism.dll")
                self.assertEqual(result.returncode, 0, result.stderr)
                with zipfile.ZipFile(self.wpk) as z:
                    self.assertEqual(sorted(z.namelist()), [
                        "icon.png", "manifest.xml",
                        "plugin/x64/FeatureLink/FeatureLink.dll",
                        "plugin/x64/FeatureLink/Newtonsoft.Json.dll"])
                    self.assertIn("<version>1.2.3</version>", z.read("manifest.xml").decode("utf-8-sig"))
                self.assertEqual(run(CHECK, self.wpk).returncode, 0)

    def test_build_stops_without_newtonsoft_and_leaves_no_old_package(self):
        for tree in TREES:
            with self.subTest(tree):
                self.wpk.write_bytes(b"package from an earlier build")
                result = self.build(tree, "FeatureLink.dll")
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Newtonsoft.Json.dll", result.stderr)
                self.assertFalse(self.wpk.exists())

    def test_check_refuses_the_contents_of_the_published_2_6_9_package(self):
        result = self.package("manifest.xml", "icon.png", "plugin/x64/FeatureLink/FeatureLink.dll")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Newtonsoft.Json.dll", result.stderr)

    def test_check_refuses_a_dll_in_the_wrong_folder_an_empty_dll_and_wintaks_own_dlls(self):
        good = ("manifest.xml", "plugin/x64/FeatureLink/FeatureLink.dll",
                "plugin/x64/FeatureLink/Newtonsoft.Json.dll")
        self.assertEqual(self.package(*good).returncode, 0)
        self.assertEqual(self.package(*good[:2], "Newtonsoft.Json.dll").returncode, 1)
        self.assertEqual(self.package(*good, content=b"").returncode, 1)
        self.assertEqual(self.package(*good, "plugin/x64/FeatureLink/WinTak.Common.dll").returncode, 1)

    def test_every_nuget_package_is_required_and_copied(self):
        for tree in TREES:
            with self.subTest(tree):
                ids = re.findall(r'<package id="([^"]+)"', (ROOT / tree / "packages.config").read_text("utf-8-sig"))
                self.assertEqual({f"{i}.dll" for i in ids} | {"FeatureLink.dll"}, set(check_wpk.REQUIRED))
                project = (ROOT / tree / "FeatureLink.csproj").read_text("utf-8-sig")
                for i in ids:
                    reference = re.search(rf'<Reference Include="{re.escape(i)}">.*?</Reference>', project, re.S)
                    self.assertIn("<Private>True</Private>", reference.group(0))
                self.assertIn("check_wpk.py", project)


if __name__ == "__main__":
    unittest.main()
