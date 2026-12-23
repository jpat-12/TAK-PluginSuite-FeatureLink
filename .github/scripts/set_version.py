#!/usr/bin/env python3
"""Set a version everywhere it is written, then run check_versions.py.

    python .github/scripts/set_version.py wintak5.6 2.12.15     # a fix in one app
    python .github/scripts/set_version.py all 2.13.0            # a new MAJOR or MINOR, for every app

Each app's version is in versions/<app> (VERSIONING.md).
"""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
V = r"\d+\.\d+\.\d+"
GRADLE = r'ext\.PLUGIN_VERSION\s*=\s*"'
ASSEMBLY = r'^\[assembly: Assembly(?:File|Informational)?Version\("'
# app -> {file: (text before the version, how many times it must be there)}
PLACES = {
    "atak5.6": {"ATAK5.6/app/build.gradle": (GRADLE, 1)},
    "atak5.7": {"ATAK5.7/app/build.gradle": (GRADLE, 1)},
    "wintak5.6": {"WinTAK5.6/MANIFEST.xml": (r"<version>", 1), "WinTAK5.6/Properties/AssemblyInfo.cs": (ASSEMBLY, 3)},
    "wintak5.7": {"WinTAK5.7/MANIFEST.xml": (r"<version>", 1), "WinTAK5.7/Properties/AssemblyInfo.cs": (ASSEMBLY, 3)},
    "takx5.8": {"TAKX5.8/src/main/java/com/featurelink/takx/FeatureLinkConstants.java": (r'\bVERSION = "', 1)},
    "cloudtak": {"CloudTAK/plugin/package.json": (r'^    "version": "', 1),
                 "CloudTAK/plugin/lib/updateCheck.ts": (r"\bVERSION = '", 1),
                 "CloudTAK/plugin/package-lock.json": (r'"name": "cloudtak-plugin-featurelink",\s*"version": "', 2)},
    "configsite": {"ConfigSite/package.json": (r'^  "version": "', 1),
                   "ConfigSite/public/home.js": (r"\bVERSION = '", 1),
                   "ConfigSite/package-lock.json": (r'"name": "featurelink-config-site",\s*"version": "', 2)},
    "takportal": {"TAKPortal/package.json": (r'^  "version": "', 1),
                  "TAKPortal/views/featurelink.ejs": (r"\bVERSION = '", 1),
                  "TAKPortal/package-lock.json": (r'"name": "featurelink-takportal-module",\s*"version": "', 2)},
    "infratak": {"Infra-TAK/featurelink_displayconfig.py": (r"^__version__ = '", 1)},
    "webtak": {},       # build.js writes it into dist/
}


def main() -> int:
    if len(sys.argv) != 3 or sys.argv[1] not in ("all", *PLACES) or not re.fullmatch(V, sys.argv[2]):
        sys.exit(f"{__doc__}\nApps: all, {', '.join(PLACES)}")
    apps = list(PLACES) if sys.argv[1] == "all" else [sys.argv[1]]
    version = sys.argv[2]
    changed = {}
    places = {name: place for app in apps for name, place in {f"versions/{app}": (r"\A", 1), **PLACES[app]}.items()}
    for name, (before, count) in places.items():
        raw = (ROOT / name).read_bytes().decode("utf-8")
        text, found = re.subn(f"({before}){V}", rf"\g<1>{version}", raw, flags=re.M)
        if found != count:
            sys.exit(f"{name}: expected the version {count} time(s), found {found}. Nothing was changed.")
        changed[name] = text
    for name, text in changed.items():
        (ROOT / name).write_bytes(text.encode("utf-8"))
    if "webtak" in apps:
        subprocess.run(["node", str(ROOT / "WebTAK/build.js")], check=True)
    return subprocess.run([sys.executable, str(ROOT / ".github/scripts/check_versions.py")]).returncode


if __name__ == "__main__":
    sys.exit(main())
