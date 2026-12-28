# CLAUDE.md: TAK-PluginSuite-FeatureLink

Facts the code can't show. Folders, tools and setup: CONTRIBUTING.md. Version rules: VERSIONING.md.

## Framework
Plugin work follows the TAK-Template-AgentWorkspace framework: its root CLAUDE.md plus the
`templates/claude/` file for the app you change. Run the template's secret-scan preflight and stage
files by name before every commit. Pull requests go into `dev`, never `main`. Branch names: `feat/`
`fix/` `bug/` `sec/` `req/` plus 1 to 4 words (this replaces the pattern in CONTRIBUTING.md).

## Shared code
- `ATAK-shared/` feeds both ATAK builds and `WinTAK5.6/` feeds 5.7. Never add source to `WinTAK5.7/`.
- WebTAK bundles `CloudTAK/plugin/lib/`: after changing it, run `node build.js` in `WebTAK/`, commit `dist/`.
- The icon folders in `ConfigSite/` and `Infra-TAK/` must stay identical.

## Build environment
- No SDK, from the root: `python3 .github/scripts/check_versions.py`, `check_icon_corpora.py` and
  `test_wpk.py` (same folder), `bash .github/scripts/atak_jvm_tests.sh`.
- `npm ci && npm run verify` in `CloudTAK/plugin`; `npm ci && npm run lint && npm test` in `ConfigSite`
  and `TAKPortal`; `npm test` in `WebTAK`; `ruff check . && pytest -q` in `Infra-TAK` (ruff 0.14.2, as in CI).
- TAKX, JDK 17: `cd TAKX5.8 && ./gradlew build -PuseStubs`. Stubs don't prove it loads in TAKX.
- `dotnet test WinTAK5.6/Tests/FeatureLink.Tests/FeatureLink.Tests.csproj -f net8.0` (CI: Windows).
- Needs the SDK: `./gradlew assembleCivDebug` in `ATAK5.x/`, and the WinTAK Release builds.

## Versioning
- `versions/<app>` is the source; change it with `python3 .github/scripts/set_version.py <app> <version>`.
- Bump PATCH only, and only for the apps you changed, to the next release number. All apps share
  MAJOR.MINOR; raising that is Jon's call.
- Release files: `ATAK-Plugin-FeatureLink-<version>-ATAK-5.6-civ-release.apk`,
  `WinTAK-Plugin-FeatureLink-<version>-5.6-civ-release.wpk`; TAKX like WinTAK. The builds don't write
  these names yet, and `check_release_assets.py` still expects the old TAKX names.

## Never run without Jon asking
- Anything that pushes, tags, publishes or submits to TAK.gov, and any `install.sh` or `uninstall.sh` on a real host.
- Never commit SDK files, `local.properties`, keystores, built packages, or real layer URLs, tokens or positions.

## Done means
- The checks for every app you touched pass; SDK builds and in-app tests not run are listed as untested.
- Secret-scan preflight clean.
