#!/usr/bin/env python3
"""Stop a release that is incomplete or that users could not install.

    python .github/scripts/check_release_assets.py <folder> <app> <version>

ATAK needs one APK for that ATAK version. It must be signed, and not with the ATAK SDK's public
development key: that key is public, so anyone could sign a fake update, and released ATAK does not
load it anyway. WinTAK needs one .wpk, TAKX its jar and installer zip. The other apps are installed
from the repository, so their releases carry no program files.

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


def wpk_field(wpk: Path, field: str) -> str | None:
    """Return a value from the package's own manifest.xml, or None if it cannot be read."""
    try:
        with zipfile.ZipFile(wpk) as package:
            text = package.read("manifest.xml").decode("utf-8-sig", "replace")
    except (KeyError, zipfile.BadZipFile):
        return None
    match = re.search(rf"<{field}>\s*([^<\s]+)\s*</{field}>", re.sub(r"<!--.*?-->", "", text, flags=re.S))
    return match.group(1) if match else None


def check(folder: Path, app: str, version: str) -> list[str]:
    files = sorted(p for p in folder.iterdir() if p.is_file())
    apks, wpks = ([p for p in files if p.suffix == ext] for ext in (".apk", ".wpk"))
    errors: list[str] = []
    if app.startswith("atak"):
        target, want = app[4:], f"{version}+{app}"
        if len(apks) != 1:
            errors.append(f"Expected one APK for ATAK {target}, found {len(apks)}.")
        for apk in apks:
            name, problems = check_apk(apk)
            errors += problems
            if name != want:
                errors.append(f"{apk.name} is version {name}, not {want}.")
    elif app.startswith("wintak"):
        if len(wpks) != 1:
            errors.append(f"Expected one .wpk for WinTAK {app[6:]}, found {len(wpks)}.")
        for wpk in wpks:
            found = wpk_field(wpk, "version")
            sdk = wpk_field(wpk, "sdkVersion") or ""
            if found != version:
                errors.append(f"{wpk.name} is version {found}, not {version}.")
            if not sdk.startswith(app[6:] + "."):
                errors.append(f"{wpk.name} is for WinTAK {sdk or 'unknown'}, not {app[6:]}.")
    elif app.startswith("takx"):
        for label, pattern in (("TAKX plugin jar", rf"plugin\.featurelink-.*{re.escape(version)}.*\.jar"),
                               ("TAKX installer zip", rf"FeatureLink-TAKX-.*{re.escape(version)}.*\.zip")):
            if not any(re.fullmatch(pattern, p.name) for p in files):
                errors.append(f"No {label} for {version}.")
    if (apks and not app.startswith("atak")) or (wpks and not app.startswith("wintak")):
        errors.append(f"The {app} release has files for another app attached.")
    return errors


def main() -> int:
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    errors = check(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
    for error in errors:
        print(f"::error::{error}")
    if not errors:
        print(f"The FeatureLink {sys.argv[2]} {sys.argv[3]} release files are present and correct.")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
