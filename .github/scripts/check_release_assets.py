#!/usr/bin/env python3
"""Stop a release that is incomplete or that ATAK users could not install.

    python .github/scripts/check_release_assets.py <folder> <version>

The folder must hold, for the given version: an APK for ATAK 5.6, an APK for ATAK 5.7, and the
TAKX jar and installer zip. A WinTAK .wpk is optional, but one tag covers the whole
suite, so a .wpk that is there must be the same version. Each APK must be signed, and not with the
ATAK SDK's public development key: that key is public, so anyone could sign a fake update, and
released ATAK does not load it anyway.

Needs `aapt2` and `apksigner` (Android build-tools) on PATH, or in $ANDROID_HOME/build-tools.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ATAK_TARGETS = ("5.6", "5.7")
# SHA-256 of the certificate in the SDK's android_keystore (alias wintec_mapping).
SDK_DEV_CERT = "ccb0994def1e512877a02bf84ef1099ebae3d156dd78e638b77f5c31c9ac7234"


def tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    versions = Path(os.environ.get("ANDROID_HOME", "/nonexistent")) / "build-tools"
    hits = sorted(versions.glob(f"*/{name}"),
                  key=lambda p: [int(n) for n in re.findall(r"\d+", p.parent.name)])
    if not hits:
        sys.exit(f"ERROR: {name} not found. Install the Android build-tools.")
    return str(hits[-1])


def check_apk(apk: Path) -> tuple[str | None, list[str]]:
    """Return the APK's versionName and what is wrong with its signature."""
    badging = subprocess.run([tool("aapt2"), "dump", "badging", str(apk)],
                             capture_output=True, text=True)
    match = re.search(r"versionName='([^']*)'", badging.stdout)
    signed = subprocess.run([tool("apksigner"), "verify", "--print-certs", str(apk)],
                            capture_output=True, text=True)
    certs = re.findall(r"certificate SHA-256 digest: ([0-9a-f]{64})", signed.stdout)
    problems = []
    if signed.returncode != 0 or not certs:
        problems.append(f"{apk.name} has no valid signature.")
    elif SDK_DEV_CERT in certs:
        problems.append(f"{apk.name} is signed with the ATAK SDK development key. "
                        "Attach the APK that TAK.gov signed.")
    return (match.group(1) if match else None), problems


def wpk_version(wpk: Path) -> str | None:
    """Return the version in the package's own manifest.xml, or None if it cannot be read."""
    try:
        with zipfile.ZipFile(wpk) as package:
            text = package.read("manifest.xml").decode("utf-8-sig", "replace")
    except (KeyError, zipfile.BadZipFile):
        return None
    match = re.search(r"<version>\s*([^<\s]+)\s*</version>", re.sub(r"<!--.*?-->", "", text, flags=re.S))
    return match.group(1) if match else None


def check(folder: Path, version: str) -> list[str]:
    files = sorted(p for p in folder.iterdir() if p.is_file())
    errors: list[str] = []
    found: dict[str, str] = {}
    wanted = {f"{version}+atak{target}": target for target in ATAK_TARGETS}
    for apk in (p for p in files if p.suffix == ".apk"):
        name, problems = check_apk(apk)
        errors += problems
        target = wanted.get(name or "")
        if target is None:
            errors.append(f"{apk.name} is version {name}, not {version} for ATAK 5.6 or 5.7.")
        elif target in found:
            errors.append(f"{apk.name} and {found[target]} are both for ATAK {target}.")
        else:
            found[target] = apk.name
    errors += [f"No APK for ATAK {t}." for t in ATAK_TARGETS if t not in found]
    for wpk in (p for p in files if p.suffix == ".wpk"):
        found_version = wpk_version(wpk)
        if found_version != version:
            errors.append(f"{wpk.name} is version {found_version}, not {version}.")
    names = [p.name for p in files]
    for label, pattern in (("TAKX plugin jar", rf"plugin\.featurelink-.*{re.escape(version)}.*\.jar"),
                           ("TAKX installer zip", rf"FeatureLink-TAKX-.*{re.escape(version)}.*\.zip")):
        if not any(re.fullmatch(pattern, n) for n in names):
            errors.append(f"No {label} for {version}.")
    return errors


def main() -> int:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    errors = check(Path(sys.argv[1]), sys.argv[2])
    for error in errors:
        print(f"::error::{error}")
    if not errors:
        print(f"All FeatureLink {sys.argv[2]} release files are present and correctly signed.")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
