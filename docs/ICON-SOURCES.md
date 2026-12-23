# Where the bundled icons come from

The display configurator ships 11 icon sets, so a layer can use the same markers people already
have in TAK. There are two identical copies:

- `TAKPortal/assets/featurelink-configurator/icons/`
- `Infra-TAK/featurelink_displayconfig_assets/icons/`

**Source:** they are the default icon sets that come with the TAK apps, as stated by the repo owner
on 2026-12-23. The images were then compared byte for byte with the icons inside ATAK-CIV 5.6.0 and
WinTAK-CIV 5.8.0.150.

| Set | Different images | Found in ATAK 5.6.0 | Found in WinTAK 5.8.0 | Found in either |
|---|---|---|---|---|
| Default | 819 | 819 | 781 | All |
| FalconView | 450 | 0 | 450 | All |
| FEMA Icons | 42 | 42 | 42 | All |
| Generic Icons | 657 | 657 | 657 | All |
| GeoOps | 48 | 1 | 47 | 47 of 48 (not `Aerial Hazard.png`) |
| Google | 96 | 96 | 96 | All |
| Incident Management Icons | 12 | 0 | 12 | All |
| OSM | 339 | 339 | 324 | All |
| Public Safety Air | 50 | 0 | 5 | 5 of 50 |
| Responder Icons | 1,077 | 0 | 1,077 | All |
| TAK-UserIcons | 91 | 0 | 0 | None. The owner got these from TAK.gov |

Public Safety Air and TAK-UserIcons were also compared with ATAK-CIV 5.9.0.4 and the TAKX 5.8.0 SDK.
Neither has them as matching image files.

## What this does not settle

This records the source, not a license. The `LICENSE` file at the top of this repo covers
FeatureLink's own code. It does not grant rights to these icons, which belong to their original
owners. No license text for the sets was found with the images.
