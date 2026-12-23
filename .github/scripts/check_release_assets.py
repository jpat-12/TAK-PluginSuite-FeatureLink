#!/usr/bin/env python3
"""Stop a release that is incomplete or that users could not install.

    python .github/scripts/check_release_assets.py <folder> [<file for the version list>]

One release carries every app, each at its own version from versions/ (VERSIONING.md section 4). The
folder must hold an APK for ATAK 5.6 and for ATAK 5.7, and the TAKX jar and installer zip. Without a
.wpk, that WinTAK version is left out of the release. The other apps are installed from the repository.
Each APK must be signed, and not with the ATAK SDK's public development key: that key is public, so
anyone could sign a fake update, and released ATAK does not load it anyway.

The version list goes into the release notes. The apps read it to tell people about an update.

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

from check_versions import load_versions, release_version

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


def check(folder: Path, versions: dict[str, str]) -> tuple[list[str], list[str]]:
    """Return what is wrong, and the apps that are in this release."""
    files = sorted(p for p in folder.iterdir() if p.is_file())
    errors: list[str] = []
    found: dict[str, str] = {}

    def add(app: str | None, file: Path, version: str | None, want: str) -> None:
        if app is None:
            errors.append(f"{file.name} is for no app of ours.")
        elif app in found:
            errors.append(f"{file.name} and {found[app]} are both for {app}.")
        else:
            found[app] = file.name
            if version != want:
                errors.append(f"{file.name} is version {version}, not {want}.")

    for apk in (p for p in files if p.suffix == ".apk"):
        name, problems = check_apk(apk)
        errors += problems
        app = next((a for a in ("atak5.6", "atak5.7") if (name or "").endswith("+" + a)), None)
        add(app, apk, name, f"{versions.get(app)}+{app}")
    for wpk in (p for p in files if p.suffix == ".wpk"):
        sdk = wpk_field(wpk, "sdkVersion") or ""
        app = next((a for a in ("wintak5.6", "wintak5.7") if sdk.startswith(a[6:] + ".")), None)
        add(app, wpk, wpk_field(wpk, "version"), versions.get(app, ""))

    errors += [f"No APK for ATAK {a[4:]}." for a in ("atak5.6", "atak5.7") if a not in found]
    for app in ("wintak5.6", "wintak5.7"):
        if app not in found:
            print(f"::warning::No .wpk for WinTAK {app[6:]}, so this release leaves that app out.")
    takx = re.escape(versions["takx5.8"])
    for label, pattern in (("TAKX plugin jar", rf"plugin\.featurelink-.*{takx}.*\.jar"),
                           ("TAKX installer zip", rf"FeatureLink-TAKX-.*{takx}.*\.zip")):
        if not any(re.fullmatch(pattern, p.name) for p in files):
            errors.append(f"No {label} for {versions['takx5.8']}.")
    return errors, [a for a in versions if a in found or not a.startswith(("atak", "wintak"))]


def version_list(versions: dict[str, str], apps: list[str]) -> str:
    """One line per app. The update messages look for `<app> <version>` in backticks."""
    new = release_version(versions)
    return "\n".join(f"- `{a} {versions[a]}`" + (" (new in this release)" if versions[a] == new else "")
                     for a in apps) + "\n"


def main() -> int:
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    versions = load_versions()
    errors, apps = check(Path(sys.argv[1]), versions)
    for error in errors:
        print(f"::error::{error}")
    if errors:
        return 1
    print("All release files are present and correct:\n" + version_list(versions, apps))
    if len(sys.argv) == 3:
        Path(sys.argv[2]).write_text(version_list(versions, apps), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
