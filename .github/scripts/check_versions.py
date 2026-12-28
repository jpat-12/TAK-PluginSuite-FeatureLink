#!/usr/bin/env python3
"""
Enforce VERSIONING.md across the FeatureLink components.

Closes the enforcement half of C-15 (adjudicated CRITICAL).

The defect this exists to make structurally unreachable:

    ATAK5.6/app/build.gradle and ATAK5.7/app/build.gradle both declared
    PLUGIN_VERSION = "2.7.24", versionCode 5, the same namespace and the same signing
    identity -- two separately-shipped artifacts with one package identity, which mutually
    overwrite on a device. And versionCode reached only 4 across the eight releases
    2.6.16 .. 2.6.24, i.e. it was not incremented per release, so Android's sole upgrade
    discriminator was frozen and every fielded device silently failed to upgrade across
    all nine releases.

Run:
    python .github/scripts/check_versions.py                 # full check
    python .github/scripts/check_versions.py --baseline REF  # also check monotonicity vs REF

Exit codes:
    0  all MUSTs satisfied
    1  at least one MUST violated (each printed with the exact remediation)
    2  the script could not read something it needs (treated as failure, never as a pass)

This script is deliberately dependency-free (stdlib only) so it runs identically on a
GitHub runner, in a pre-commit hook, and on a developer workstation with no venv.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# ATAK target ordinal -> the last two digits of versionCode. See VERSIONING.md section 3.
ATAK_TARGET_ORDINAL = {"5.6": 6, "5.7": 7, "5.8": 8, "5.9": 9}

SEMVER_RE = re.compile(r"^(?P<major>\d+)\.(?P<minor>\d+)\.(?P<patch>\d+)$")

failures: list[str] = []
notes: list[str] = []
exemptions_applied: list[str] = []

# ---------------------------------------------------------------------------
# Documented exemptions.
#
# One of this suite's version-policy deviations is a DELIBERATE engineering decision,
# recorded in VERSIONING.md, not a defect to be "fixed" by editing a number:
#
#   * ATAK 5.6 to 5.9 share one applicationId on purpose (VERSIONING.md §7). Splitting
#     them makes the new package a different application to Android, so it installs
#     ALONGSIDE the old one; uninstalling the old one destroys all saved layers, display
#     configs and PLI settings, and no config export/import path exists yet. §7's own
#     rule: no version-scheme change reaches a fielded device before that ships.
#
# An exemption downgrades ONLY its exact, named deviation from a failure to a printed
# note. Any OTHER version drift — a typo'd version, a newly-diverged declaration, the
# WinTAK id collision — still fails the build. Each entry states the condition under
# which it must be removed. See VERSIONING.md §8.
EXEMPTIONS: dict[str, dict[str, str]] = {
    "atak-shared-applicationid": {
        "reason": "ATAK 5.6 to 5.9 share one applicationId on purpose (VERSIONING.md §7): "
                  "splitting it strands saved layers, display configs and PLI settings on "
                  "upgrade, and no config export/import path exists yet.",
        "until": "config export/import ships (VERSIONING.md §7) — then split the applicationIds.",
    },
}


def fail(item: str, detail: str, remedy: str) -> None:
    failures.append(f"  [{item}] {detail}\n        FIX: {remedy}")


def note(msg: str) -> None:
    notes.append(f"  - {msg}")


def exempt(key: str, what: str) -> None:
    """Record that a named, documented deviation was recognised and not counted as a failure."""
    e = EXEMPTIONS[key]
    exemptions_applied.append(
        f"  [{key}] {what}\n        WHY:   {e['reason']}\n        UNTIL: {e['until']}")


def read(path: str) -> str | None:
    full = os.path.join(ROOT, path)
    if not os.path.isfile(full):
        return None
    with open(full, encoding="utf-8", errors="replace") as fh:
        return fh.read()


def read_xml(path: str) -> str | None:
    """
    As read(), with XML comments stripped.

    Every element lookup here is a regex over raw text, and first_group() takes the FIRST
    match. WinTAK5.7/MANIFEST.xml once opened with a comment that quoted the pre-C-17 values
    verbatim ("previously declared <id>FeatureLink</id> and <version>2.6.9</version>"), so
    the gate read those instead of the live elements below them and reported two violations
    that did not exist: a duplicate <id> when the ids are in fact distinct, and version
    2.6.9 when the file says otherwise. A checker that reports phantom failures gets ignored,
    which is worse than not having it.
    """
    raw = read(path)
    return None if raw is None else re.sub(r"<!--.*?-->", "", raw, flags=re.S)


def version_code(suite: str, atak_target: str) -> int:
    """versionCode = MAJOR*1_000_000 + MINOR*10_000 + PATCH*100 + ATAK_TARGET_ORDINAL"""
    m = SEMVER_RE.match(suite)
    if not m:
        raise ValueError(f"not SemVer: {suite!r}")
    return (
        int(m["major"]) * 1_000_000
        + int(m["minor"]) * 10_000
        + int(m["patch"]) * 100
        + ATAK_TARGET_ORDINAL[atak_target]
    )


def first_group(pattern: str, text: str | None, flags: int = 0) -> str | None:
    if text is None:
        return None
    m = re.search(pattern, text, flags)
    return m.group(1) if m else None


# ---------------------------------------------------------------------------
# 1. The canonical version of each app
# ---------------------------------------------------------------------------

ATAK_APPS = tuple(f"atak{target}" for target in ATAK_TARGET_ORDINAL)
APPS = (*ATAK_APPS, "wintak5.6", "wintak5.7", "takx5.8",
        "cloudtak", "configsite", "takportal", "infratak", "webtak")


def number(version: str) -> tuple[int, ...]:
    return tuple(int(n) for n in version.split("."))


def load_versions() -> dict[str, str]:
    found = {}
    for app in APPS:
        raw = read(f"versions/{app}")
        if raw is None:
            print(f"FATAL: versions/{app} is missing. It is the source of truth for that app's "
                  "version (VERSIONING.md section 1).", file=sys.stderr)
            sys.exit(2)
        if not SEMVER_RE.match(raw.strip()):
            print(f"FATAL: versions/{app} contains {raw.strip()!r}, which is not SemVer "
                  "MAJOR.MINOR.PATCH.", file=sys.stderr)
            sys.exit(2)
        found[app] = raw.strip()
    extra = set(os.listdir(os.path.join(ROOT, "versions"))) - set(APPS)
    if extra:
        fail("versions", f"unknown app(s): {', '.join(sorted(extra))}",
             "add the app to APPS here and to PLACES in set_version.py, or delete the file")
    if len({number(v)[:2] for v in found.values()}) > 1:
        fail("versions", "the apps are not all on the same MAJOR.MINOR (VERSIONING.md section 1): "
             + ", ".join(f"{a} {v}" for a, v in found.items()),
             "raise MAJOR or MINOR for all apps at once: set_version.py all <version>")
    return found


def release_version(versions: dict[str, str]) -> str:
    """The number of the next release: the highest version of any app."""
    return max(versions.values(), key=number)


# ---------------------------------------------------------------------------
# 2. Per-component declared versions
# ---------------------------------------------------------------------------

def check_declarations(versions: dict[str, str]) -> None:
    """VERSIONING.md section 1: every declaration equals its app's file in versions/."""

    for app in ATAK_APPS:
        tree, suite = app.upper(), versions[app]
        path = f"{tree}/app/build.gradle"
        text = read(path)
        if text is None:
            fail(tree, f"{path} not found", "restore the file")
            continue
        declared = first_group(r"""ext\.PLUGIN_VERSION\s*=\s*["']([^"']+)["']""", text)
        if declared is None:
            fail(tree, f"{path}: no ext.PLUGIN_VERSION declaration",
                 'add: ext.PLUGIN_VERSION = "<the version in versions/>"')
        elif declared != suite:
            fail(tree, f"{path}: PLUGIN_VERSION is {declared!r}, versions/ says {suite!r}",
                 f'set ext.PLUGIN_VERSION = "{suite}"')

    for tree in ("WinTAK5.6", "WinTAK5.7"):
        suite = versions[tree.lower()]
        man = read_xml(f"{tree}/MANIFEST.xml")
        declared = first_group(r"<version>\s*([^<\s]+)\s*</version>", man)
        if declared is None:
            fail(tree, f"{tree}/MANIFEST.xml: no <version> element", "add one")
        elif declared != suite:
            fail(tree, f"{tree}/MANIFEST.xml: <version> is {declared!r}, versions/ says {suite!r}",
                 f"set <version>{suite}</version>")

        asm = read(f"{tree}/Properties/AssemblyInfo.cs")
        for attr in ("AssemblyVersion", "AssemblyFileVersion"):
            got = first_group(rf'{attr}\("([^"]+)"\)', asm)
            if got is None:
                fail(tree, f"{tree}/Properties/AssemblyInfo.cs: no {attr}", f"add [assembly: {attr}(...)]")
                continue
            # .NET assembly versions are 4-part; compare the first three components.
            if ".".join(got.split(".")[:3]) != suite:
                fail(tree,
                     f"{tree}/Properties/AssemblyInfo.cs: {attr} is {got!r}, versions/ says {suite!r}",
                     f'set the first three parts of {attr} to {suite} -- the package manifest and the '
                     f"compiled assembly disagreeing by a whole major line means Windows file "
                     f"properties, crash telemetry and support triage all report the wrong build")

        # The text Windows shows as "Product version". It carries the SDK after a "+".
        product = first_group(r'AssemblyInformationalVersion\("([^"+]+)', asm)
        if product != suite:
            fail(tree, f"{tree}/Properties/AssemblyInfo.cs: AssemblyInformationalVersion is "
                       f"{product!r}, versions/ says {suite!r}",
                 "run .github/scripts/set_version.py")

    for path, key, app in (("CloudTAK/plugin/package.json", "CloudTAK", "cloudtak"),
                           ("ConfigSite/package.json", "Config site", "configsite"),
                           ("TAKPortal/package.json", "TAK Portal", "takportal")):
        suite = versions[app]
        raw = read(path)
        if raw is None:
            fail(key, f"{path} not found", "restore the file")
            continue
        try:
            declared = json.loads(raw).get("version")
        except json.JSONDecodeError as exc:
            fail(key, f"{path} is not valid JSON: {exc}", "fix the JSON")
            continue
        if declared != suite:
            fail(key, f"{path}: version is {declared!r}, versions/ says {suite!r}",
                 f'set "version": "{suite}"')

    # The version each update check compares with.
    for path, app in (("CloudTAK/plugin/lib/updateCheck.ts", "cloudtak"),
                      ("ConfigSite/public/home.js", "configsite"),
                      ("TAKPortal/views/featurelink.ejs", "takportal")):
        declared = first_group(r"\bVERSION = '([^']+)'", read(path))
        if declared != versions[app]:
            fail(app, f"{path}: VERSION is {declared!r}, versions/ says {versions[app]!r}",
                 "run .github/scripts/set_version.py")

    suite = versions["infratak"]
    infra = read("Infra-TAK/featurelink_displayconfig.py")
    declared = first_group(r"""^__version__\s*=\s*["']([^"']+)["']""", infra, re.M)
    if declared is None:
        fail("Infra-TAK", "Infra-TAK/featurelink_displayconfig.py: no __version__",
             f'add: __version__ = "{suite}" -- an operator cannot otherwise state which '
             f"configurator build generated a config")
    elif declared != suite:
        fail("Infra-TAK", f"__version__ is {declared!r}, versions/ says {suite!r}",
             f'set __version__ = "{suite}"')

    # WebTAK: the version is baked into the committed bundle.
    suite = versions["webtak"]
    webtak_path = "WebTAK/dist/featurelink-webtak.plugin.js"
    webtak = read(webtak_path)
    if webtak is not None:
        declared = first_group(r"__FEATURELINK_VERSION__ = '([^']+)'", webtak)
        if declared != suite:
            fail("WebTAK", f"{webtak_path}: version is {declared!r}, versions/ says {suite!r}",
                 "run: node WebTAK/build.js")

    # TAKX 5.8: TAKX5.8/build.gradle reads versions/takx5.8 directly; the plugin annotation needs a
    # compile-time constant, so FeatureLinkConstants.VERSION is a literal that must match.
    suite = versions["takx5.8"]
    takx_path = "TAKX5.8/src/main/java/com/featurelink/takx/FeatureLinkConstants.java"
    takx = read(takx_path)
    if takx is not None:
        declared = first_group(r'\bVERSION\s*=\s*"([^"]+)"', takx)
        if declared is None:
            fail("TAKX5.8", f"{takx_path}: no VERSION constant",
                 f'add: public static final String VERSION = "{suite}";')
        elif declared != suite:
            fail("TAKX5.8", f"{takx_path}: VERSION is {declared!r}, versions/ says {suite!r}",
                 f'set VERSION = "{suite}"')


# ---------------------------------------------------------------------------
# 3. versionCode derivation, and distinct package identity per target
# ---------------------------------------------------------------------------

def check_atak_identity(versions: dict[str, str]) -> None:
    namespaces: dict[str, str] = {}

    for tree, target in ((f"ATAK{t}", t) for t in ATAK_TARGET_ORDINAL):
        path = f"{tree}/app/build.gradle"
        text = read(path)
        if text is None:
            continue

        atak_version = first_group(r"""ext\.ATAK_VERSION\s*=\s*["']([^"']+)["']""", text) or ""
        if not atak_version.startswith(target):
            fail(tree, f"{path}: ATAK_VERSION is {atak_version!r}, expected the {target}.x line",
                 f"set ext.ATAK_VERSION = '{target}.0'")

        suite = versions[tree.lower()]
        expected = version_code(suite, target)
        literal = first_group(r"^\s*versionCode\s+(\d+)\s*$", text, re.M)
        if literal is not None:
            fail(tree,
                 f"{path}: versionCode is the hand-typed literal {literal}. "
                 f"VERSIONING.md section 3 forbids a literal -- a hand-edited upgrade "
                 f"discriminator is exactly how it stayed frozen at 4 across nine releases.",
                 f"compute it in the Gradle script:\n"
                 f"             def (maj, min, pat) = PLUGIN_VERSION.tokenize('.')*.toInteger()\n"
                 f"             versionCode maj*1000000 + min*10000 + pat*100 + "
                 f"{ATAK_TARGET_ORDINAL[target]}\n"
                 f"             // -> {expected} for version {suite}, ATAK {target}")
        else:
            derived = first_group(r"^\s*versionCode\s+(.+)$", text, re.M)
            if derived is None:
                fail(tree, f"{path}: no versionCode at all", f"add the derived expression (-> {expected})")
            elif str(ATAK_TARGET_ORDINAL[target]) not in derived:
                fail(tree,
                     f"{path}: versionCode expression {derived.strip()!r} does not include the "
                     f"ATAK target ordinal {ATAK_TARGET_ORDINAL[target]}",
                     "the ATAK targets must produce different versionCodes")
            else:
                note(f"{tree}: versionCode is derived; expected value for {suite} is {expected}")

        # Accepts both Gradle spellings: `namespace 'x'` and `namespace = 'x'`.
        ns = first_group(r"""^\s*namespace\s*=?\s*["']([^"']+)["']""", text, re.M) or \
             first_group(r"""^\s*applicationId\s*=?\s*["']([^"']+)["']""", text, re.M)
        if ns:
            namespaces[tree] = ns

    if len(set(namespaces.values())) < len(namespaces):
        exempt("atak-shared-applicationid",
               f"{'/'.join(namespaces)} share package identity {', '.join(sorted(set(namespaces.values())))!r}")
        for older, newer in zip(ATAK_APPS, ATAK_APPS[1:]):
            if number(versions[newer]) < number(versions[older]):
                fail(newer.upper(), f"version {versions[newer]} is lower than {older}'s {versions[older]}. "
                                    "They are one app to Android, so someone who updates ATAK could not "
                                    "install it over the old one.", f"raise versions/{newer} as well")

    for tree, target in ((f"ATAK{t}", t) for t in ATAK_TARGET_ORDINAL):
        text = read(f"{tree}/app/build.gradle")
        vn = first_group(r"^\s*versionName\s+(.+)$", text, re.M) if text else None
        if vn is not None and f"atak{target}" not in vn:
            fail(tree,
                 f"versionName {vn.strip()!r} does not embed the ATAK target. Inside the APK, "
                 f"versionName/packageName/plugin-api were identical between the builds; "
                 f"disambiguation relied entirely on the archivesBaseName FILENAME, which is "
                 f"not carried into the installed package.",
                 f'set versionName "${{PLUGIN_VERSION}}+atak{target}"')


def check_wintak_identity() -> None:
    ids: dict[str, str] = {}
    for tree in ("WinTAK5.6", "WinTAK5.7"):
        pid = first_group(r"<id>\s*([^<\s]+)\s*</id>", read_xml(f"{tree}/MANIFEST.xml"))
        if pid:
            ids[tree] = pid
    if len(ids) == 2 and len(set(ids.values())) == 1:
        fail("WinTAK5.6/WinTAK5.7",
             f"both MANIFEST.xml files declare the SAME <id> {next(iter(ids.values()))!r}. "
             f"WinTAK's plugin loader identifies packages by id+version; with the same id and "
             f"the same version, installing one over the other is undefined behaviour (C-17).",
             "give 5.7 its own id: <id>FeatureLink.WinTAK57</id>")


# ---------------------------------------------------------------------------
# 4. The monotonicity gate -- the assertion whose absence froze versionCode at 4
# ---------------------------------------------------------------------------

def git_show(ref: str, path: str) -> str | None:
    try:
        out = subprocess.run(["git", "show", f"{ref}:{path}"], cwd=ROOT,
                             capture_output=True, check=False)
        return out.stdout.decode("utf-8", "replace") if out.returncode == 0 else None
    except OSError:
        return None


def check_monotonic(versions: dict[str, str], baseline: str) -> None:
    """No app's version goes down, and a MINOR bump resets PATCH. A versionCode is a pure function
    of the version, so a version that only rises keeps versionCode rising too."""
    one_version = git_show(baseline, "VERSION")     # before each app had its own
    for app, version in versions.items():
        raw = git_show(baseline, f"versions/{app}") or one_version
        old = SEMVER_RE.match(raw.strip()) if raw else None
        if old is None:
            note(f"{app}: {baseline} has no version to compare against.")
            continue
        new = SEMVER_RE.match(version)
        before, after = (tuple(int(m[k]) for k in ("major", "minor", "patch")) for m in (old, new))
        if after < before:
            fail(app, f"the version goes DOWN: {raw.strip()} at {baseline} -> {version} now. Android and "
                      f"WinTAK would refuse or skip the update.", f"raise versions/{app}")
        if after[:2] > before[:2] and after[2] != 0:
            fail(app, f"{raw.strip()} -> {version} raises MAJOR or MINOR but keeps a PATCH number (that is how "
                      f"2.6.24 became 2.7.24).", f"use {after[0]}.{after[1]}.0")


def check_release_number(versions: dict[str, str]) -> None:
    """Every app changed since the last release carries the number of the next one, so a release
    number is never used twice and an unchanged app keeps its version."""
    out = subprocess.run(["git", "tag", "--list", "v*"], cwd=ROOT, capture_output=True, text=True, check=False)
    tags = [t for t in out.stdout.split() if SEMVER_RE.match(t[1:])]
    if not tags:
        note("no v<version> release tag yet, so there is no last release to compare against.")
        return
    last = max(tags, key=lambda t: number(t[1:]))
    one_version = git_show(last, "VERSION")
    changed = {app: v for app, v in versions.items()
               if v != (git_show(last, f"versions/{app}") or one_version or "").strip()}
    want = max([number(last[1:])[:2] + (number(last[1:])[2] + 1,), *map(number, changed.values())])
    for app, version in changed.items():
        if number(version) != want:
            target = ".".join(map(str, want))
            fail(app, f"{version} changed since {last}, but the next release is {target}.",
                 f"set_version.py {app} {target}")


# ---------------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--baseline", default=None,
                    help="git ref to compare the versions against (e.g. the PR merge base)")
    ap.add_argument("--release-version", action="store_true", help="only print the number of the next release")
    args = ap.parse_args()

    versions = load_versions()
    if args.release_version:
        print(release_version(versions))
        return 0
    for app, version in versions.items():
        code = f"  (versionCode {version_code(version, app[4:])})" if app.startswith("atak") else ""
        print(f"{app:10} {version}{code}")
    print()

    check_declarations(versions)
    check_atak_identity(versions)
    check_wintak_identity()
    check_release_number(versions)
    if args.baseline:
        check_monotonic(versions, args.baseline)

    if notes:
        print("Notes:")
        print("\n".join(notes))
        print()

    if exemptions_applied:
        print(f"Documented exemptions applied ({len(exemptions_applied)}) -- see VERSIONING.md §8.")
        print("These are deliberate, tracked deviations, NOT passes. Each must be removed when")
        print("its UNTIL condition is met:\n")
        print("\n\n".join(exemptions_applied))
        print()

    if failures:
        print(f"VERSION POLICY: {len(failures)} violation(s) of VERSIONING.md\n")
        print("\n\n".join(failures))
        print("\nThis gate fails the build. It does not warn. See VERSIONING.md.")
        return 1

    if exemptions_applied:
        print("VERSION POLICY: OK -- all MUSTs satisfied except the documented exemptions above.")
    else:
        print("VERSION POLICY: OK -- all MUSTs in VERSIONING.md are satisfied.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
