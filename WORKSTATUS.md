# Work Status

**As of:** 2026-12-23, every app at 2.12.14 on `dev`. From here on a fix raises only the apps it changes (`versions/`).

"Tested on a device" means someone ran it in the real app. CI does not count.

| Module | Built by CI | Tested in the real app | What is left before a release |
|---|---|---|---|
| ATAK 5.6 | Unit tests only (the SDK is licensed) | Not since 2.6.22 | Load the APK and show a layer, then get it signed by TAK.gov |
| ATAK 5.7 | Unit tests only | No | Same as ATAK 5.6 |
| ATAK 5.8 | Unit tests only | No | Same as ATAK 5.6 |
| ATAK 5.9 | Unit tests only | No | Same as ATAK 5.6 |
| TAKX 5.8 | Yes, with the Windows installer | Yes | Nothing known |
| WinTAK 5.6 (long-term support) | Unit tests only | No record | Build a new `.wpk` and load it once. The published 2.6.9 one lacks `Newtonsoft.Json.dll`. It is unsigned |
| WinTAK 5.7 (long-term support) | Unit tests only (same code as 5.6) | No | Build its `.wpk` with the WinTAK 5.7 DLLs and load it once. Use TAKX 5.8 for new desktop set-ups |
| CloudTAK | Yes | No record for 2.12 | Run the checks in `docs/testing/cloudtak.md` on a server |
| TAK Portal | Yes | No record for 2.12 | Install on a server and open a config in ATAK |
| Infra-TAK (deprecated) | Yes | No | Not released |

**Known gaps**

- Position reports already saved to ArcGIS can only be deleted by the layer's owner (`PRIVACY.md`).
- Settings cannot be exported, so uninstalling a plugin loses its layers (`VERSIONING.md` section 7).
- The sources and licenses of the bundled icon sets are not recorded (`QUESTIONS-FOR-OWNER.md`).

How to make a release is in `SECURITY.md`. Test steps for each module are in `docs/testing/`. The August
2026 audit reports are in `docs/remediation/`.
