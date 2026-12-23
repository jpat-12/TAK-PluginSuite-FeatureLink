#!/usr/bin/env python3
"""Set the suite version everywhere it is written, then run check_versions.py.

    python .github/scripts/set_version.py 2.12.15

One version and one tag cover the whole suite (VERSIONING.md).
"""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
V = r"\d+\.\d+\.\d+"
# file -> (text before the version, how many times it must be there)
PLACES = {
    "VERSION": (r"\A", 1),
    "ATAK5.6/app/build.gradle": (r'ext\.PLUGIN_VERSION\s*=\s*"', 1),
    "ATAK5.7/app/build.gradle": (r'ext\.PLUGIN_VERSION\s*=\s*"', 1),
    "WinTAK5.6/MANIFEST.xml": (r"<version>", 1),
    "WinTAK5.6/Properties/AssemblyInfo.cs": (r'^\[assembly: Assembly(?:File|Informational)?Version\("', 3),
    "WinTAK5.7/MANIFEST.xml": (r"<version>", 1),
    "WinTAK5.7/Properties/AssemblyInfo.cs": (r'^\[assembly: Assembly(?:File|Informational)?Version\("', 3),
    "CloudTAK/plugin/package.json": (r'^    "version": "', 1),
    "CloudTAK/plugin/package-lock.json": (r'"name": "cloudtak-plugin-featurelink",\s*"version": "', 2),
    "ConfigSite/package.json": (r'^  "version": "', 1),
    "ConfigSite/package-lock.json": (r'"name": "featurelink-config-site",\s*"version": "', 2),
    "TAKPortal/package.json": (r'^  "version": "', 1),
    "TAKPortal/package-lock.json": (r'"name": "featurelink-takportal-module",\s*"version": "', 2),
    "Infra-TAK/featurelink_displayconfig.py": (r"^__version__ = '", 1),
    "TAKX5.8/src/main/java/com/featurelink/takx/FeatureLinkConstants.java": (r'\bVERSION = "', 1),
}


def main() -> int:
    if len(sys.argv) != 2 or not re.fullmatch(V, sys.argv[1]):
        sys.exit(__doc__)
    changed = {}
    for name, (before, count) in PLACES.items():
        raw = (ROOT / name).read_bytes().decode("utf-8")
        text, found = re.subn(f"({before}){V}", rf"\g<1>{sys.argv[1]}", raw, flags=re.M)
        if found != count:
            sys.exit(f"{name}: expected the version {count} time(s), found {found}. Nothing was changed.")
        changed[name] = text
    for name, text in changed.items():
        (ROOT / name).write_bytes(text.encode("utf-8"))
    if (ROOT / "WebTAK/build.js").is_file():
        subprocess.run(["node", str(ROOT / "WebTAK/build.js")], check=True)
    return subprocess.run([sys.executable, str(ROOT / ".github/scripts/check_versions.py")]).returncode


if __name__ == "__main__":
    sys.exit(main())
