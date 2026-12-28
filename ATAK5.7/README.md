# FeatureLink

An ATAK plugin that bridges ATAK and ArcGIS Feature Services, enabling operators to push map items to hosted feature layers, track PLI history on the map, and manage both private (authenticated) and public ArcGIS layers — all without leaving ATAK.

---

## Features

- **ArcGIS Integration** — Authenticate to an ArcGIS Portal, browse hosted feature layers, and push point items directly from the ATAK map.
- **PLI Auto-Send** — Continuously stream your device's position to a designated ArcGIS Feature Layer on a configurable interval.
- **PLI History Overlay** — Renders up to 5 fading breadcrumb markers on the map showing recent PLI positions (color-matched to your team).
- **Public Layer Support** — Add and manage public ArcGIS Feature Service URLs without authentication.
- **Auto-Iconset Generation** *(new; not yet field-tested)* — Pasting a Feature Service URL reads the layer's own picture-marker (`esriPMS`) renderer symbols and builds a matching ATAK iconset **on-device, no server round-trip**, so the layer's custom marker icons render locally *and* on any other device that ingests the same link. The UID/group/filenames are computed from a frozen cross-platform contract ([`../AUTO-ICONSET-SPEC.md`](../AUTO-ICONSET-SPEC.md)), so a marker shared to another platform resolves to the same icon. A display config that references a missing iconset whose source layer is known is regenerated locally instead of prompting.
- **Radial Menu Integration** — "Send to Feature Layer" action appears on the radial menu of any point map item.
- **QR Code Share** — Generate and scan QR codes to share portal credentials or layer URLs between devices.
- **Two tabs** — Layers and My position, with a page per layer, Add layer, and Account and settings as pages of their own.

---

## Requirements

| Item | Version |
|---|---|
| ATAK-CIV | 5.7.0 |
| Android Min SDK | 26 (Android 8.0) |
| Android Target SDK | 34 |
| Java | 17 |
| Gradle | 8.14.9 |

---

## Build

### Prerequisites

1. Install Android Studio (Hedgehog or later recommended).
2. Unpack the ATAK-CIV 5.7.0 SDK somewhere outside this repository.
3. Create `ATAK5.7/local.properties` (gitignored):

```properties
sdk.dir=/path/to/Android/Sdk
sdk.path=/path/to/ATAK-CIV-5.7.0-SDK
```

If you have access to the TAK Maven repository, set `takrepo.url`, `takrepo.user` and
`takrepo.password` instead of `sdk.path`.

The code is in [`../ATAK-shared`](../ATAK-shared), which every ATAK version builds. Only
`ShareImportResolver.java` differs: ATAK 5.6 has its own.

### Build commands

```bash
# Debug APK (CIV flavor)
./gradlew assembleCivDebug

# Release APK
./gradlew assembleCivRelease
```

Both are signed with the SDK's development key, so they load only in the developer ATAK from the
SDK. To get an APK for other people, see "Making a release" in [`../SECURITY.md`](../SECURITY.md).

The output APK will be in `app/build/outputs/apk/civ/debug/` or `.../release/`.

### Flavors

| Flavor | Description |
|---|---|
| `civ` | ATAK-CIV (default) |
| `mil` | ATAK-MIL |
| `gov` | ATAK-GOV (appends `.gov` suffix) |

---

## Installation

1. Side-load the signed APK onto your Android device running ATAK-CIV 5.7.0.
2. In ATAK, open **Settings > Manage Plugins** and enable FeatureLink.
3. The FeatureLink toolbar button will appear in the ATAK toolbar.

---

## Usage

The panel has two tabs, **Layers** and **My position**. The round button at the top right opens
**Account and settings**. A page that opens over a tab has a back button, and the system back
button does the same.

### Layers

- Each layer on this device has a switch (on the map or not), what is on the map and when it was
  last updated, and the symbols it draws. The button beside **Add layer** updates every layer.
- Tap a layer for its own page: **Show on map**, **Refresh every**, **Show only**, **Update**,
  **Share** and **Remove**.
- **Show only** takes an ArcGIS `where` clause (for example `STATUS = 'Open' AND PRIORITY >= 2`)
  that is sent with every query for that layer, so only matching features are downloaded. The
  large-layer prompt offers it too, and **Show everything** clears it. It is kept on this device
  only; it is not part of a shared config or code.
- **In your ArcGIS account** and **Shared with you** list the layers that are not on this device
  yet. The button on the row downloads one.
- **Add layer** scans a code, takes a pasted Feature Service link, or opens a settings file (the
  JSON from the setup page). Pasting a link also builds the layer's own marker icons on the device
  (see **Auto-Iconset Generation** above); an "Icons ready: …" toast confirms it.

### My position

1. Sign in, then **Scan the team's code**, **Paste a link** or **Start a new team**.
2. Turn the switch on to send your position to the team's layer every 30 seconds.
3. **Show code** invites someone, **Switch** changes team, and **Keep or delete position** ends the
   day: your last position stays on the layer, or every position this device sent is removed.

### Account and settings

Sign in to or out of ArcGIS, count the features in your layers, or remove every layer from this
device.

### Send to Feature Layer (Radial Menu)

Long-press any point map item to open its radial menu. Tap **Send to Feature Layer** to push that item's coordinates and metadata to the selected ArcGIS layer.

### QR Codes

FeatureLink reads four kinds of QR code. **Scan code** and **Scan the team's code** accept all four
and open the page that fits.

| Where to scan | What it does |
|---|---|
| Layers, Add layer, **Scan code** | Adds a layer to the list |
| My position, **Scan the team's code** | Signs in if the code has a sign-in, and sets the team |
| My position, Paste a link, the scan button | Fills in the team's link |

---

## QR Code Schemas

All FeatureLink QR codes are UTF-8 JSON. Every payload includes `"v":1` (schema version) and a `"type"` discriminator. Only the fields listed for each type are required; unknown fields are ignored.

---

### 1 — Credentials (`type: "credentials"`)

Use this when you only want to share an ArcGIS sign-in. Scanning it fills in the portal URL, username, and password and signs in automatically. No layer data is touched.

```json
{
  "v": 1,
  "type": "credentials",
  "portal": "https://www.arcgis.com",
  "user": "jsmith",
  "pass": "hunter2"
}
```

| Field | Required | Notes |
|---|---|---|
| `portal` | No | Defaults to `https://www.arcgis.com` if omitted |
| `user` | **Yes** | ArcGIS username |
| `pass` | **Yes** | ArcGIS password |

---

### 2 — PLI Endpoint (`type: "pli_endpoint"`)

Use this when you want to share only the Feature Layer URL that devices should stream their PLI to. The device must already be signed in. Scanning it sets the PLI destination immediately — no credentials required.

```json
{
  "v": 1,
  "type": "pli_endpoint",
  "url": "https://services.arcgis.com/ORG/arcgis/rest/services/TeamPLI/FeatureServer/0"
}
```

| Field | Required | Notes |
|---|---|---|
| `url` | **Yes** | ArcGIS Feature Layer REST endpoint |

---

### 3 — Layer Download (`type: "layer_config"`)

Use this when you want to share a Feature Layer URL that should be added to the Layers list and downloaded. Set `"private": true` for layers that require authentication; the device must already be signed in to download those.

```json
{
  "v": 1,
  "type": "layer_config",
  "url": "https://services.arcgis.com/ORG/arcgis/rest/services/Roads/FeatureServer/0",
  "name": "Roads",
  "private": false
}
```

| Field | Required | Notes |
|---|---|---|
| `url` | **Yes** | ArcGIS Feature Layer REST endpoint |
| `name` | No | Display name; falls back to the URL if omitted |
| `private` | No | `true` = authenticated layer; defaults to `false` |

---

### 4 — Full PLI Bundle (`type: "pli_config"`)

Use this to onboard a new device in one scan: it signs the device into ArcGIS **and** sets the PLI destination. FeatureLink also accepts the same type without `user` and `pass`, and that is what **Show code** on My position makes.

```json
{
  "v": 1,
  "type": "pli_config",
  "portal": "https://www.arcgis.com",
  "user": "jsmith",
  "pass": "hunter2",
  "url": "https://services.arcgis.com/ORG/arcgis/rest/services/TeamPLI/FeatureServer/0",
  "name": "Alpha Team PLI"
}
```

| Field | Required | Notes |
|---|---|---|
| `portal` | No | Defaults to `https://www.arcgis.com` if omitted |
| `user` | **Yes** | ArcGIS username |
| `pass` | **Yes** | ArcGIS password |
| `url` | **Yes** | PLI Feature Layer REST endpoint |
| `name` | No | Layer display name; informational only |

---

### Generating QR codes outside the app

Any QR code generator (Python, web tool, etc.) can produce FeatureLink-compatible codes. Encode the JSON as UTF-8 plain text at any standard size (512 × 512 px recommended). Example with Python:

```python
import json, qrcode

payload = {
    "v": 1,
    "type": "credentials",
    "portal": "https://www.arcgis.com",
    "user": "jsmith",
    "pass": "hunter2"
}

img = qrcode.make(json.dumps(payload))
img.save("featurelink_creds.png")
```

---

## Architecture

```
com.atakmap.android.featurelink
├── plugin/
│   ├── FeatureLinkLifecycle.java   # AbstractPlugin entry point
│   └── FeatureLinkTool.java        # Toolbar button, fires SHOW_PLUGIN intent
├── arcgis/
│   ├── ArcGISAuthManager.java      # Token lifecycle, uses AtakAuthenticationDatabase
│   ├── ArcGISRestClient.java       # All HTTP calls (generateToken, query, applyEdits, fetchJson, …)
│   ├── AutoIconset.java            # ArcGIS renderer → on-device ATAK iconset (AUTO-ICONSET-SPEC.md)
│   └── ArcGISLayer.java            # Data model with JSON serialization
├── radial/
│   └── FeatureLinkMenuFactory.java # Injects "Send to Feature Layer" into radial menu
├── FeatureLinkMapComponent.java    # DropDownMapComponent, registers receivers + menu factory
├── FeatureLinkDropDownReceiver.java# UI controller: tabs, pages, sync
├── LayerListAdapter.java           # Rows of the layer lists
├── LayerSymbols.java               # A layer's own symbols, drawn small
├── PanelDialog.java                # Questions and messages in the panel's look
├── PanelViews.java                 # Small view helpers
├── PliHistoryOverlay.java          # Fading breadcrumb markers on the ATAK map
├── QrHelper.java                   # QR code generation (ZXing)
├── QrScanActivity.java             # Camera-based QR scanning activity
└── QrScanDialog.java               # In-plugin QR scan dialog wrapper
```

### Key intents

| Intent action | Purpose |
|---|---|
| `com.atakmap.android.featurelink.SHOW_PLUGIN` | Opens the FeatureLink drop-down |
| `com.atakmap.android.featurelink.SEND_TO_LAYER` | Sends a selected map item to the active layer |

---

## Dependencies

| Library | Version | Purpose |
|---|---|---|
| ATAK Plugin SDK | 5.7.0 | Core ATAK APIs |
| ZXing Core | 3.5.2 | QR code generation / scanning |

All HTTP calls to ArcGIS REST use plain `HttpURLConnection` — no third-party HTTP client required.

---

## License

Licensed under the Apache License, Version 2.0. See the [LICENSE](../LICENSE) file for details.
