# VERIFY — one layer, every client

A single end-to-end check of the suite's main promise: a layer configured once (in TAK Portal or
the Display Configurator) reaches every client, shows up on the map with its styling, and data
the operator creates in the field is written back to ArcGIS.

Run it after any change to `CONFIG-FORMAT.md`, a parser (`QrHelper`, `DisplayConfig`,
`importConfig.ts`, `ShareConfig.cs`), a download path, or `applyEdits` code. The detailed
per-component guides in [`docs/testing/`](docs/testing/README.md) cover everything else.

Each step names the code it exercises, so a failure points at a file rather than a symptom.
**"Write-back" in this suite means `applyEdits` adds and updates**: Send-to-layer adds a new row
for a map item; PLI adds this device's row once, then updates it. No client edits the attributes
or geometry of a feature it *downloaded* and pushes that change back; downloaded features are
read-only CoT on the map.

---

## 0. Set up once (shared by every client)

Use only synthetic data. Nothing here should name a real unit, callsign or location.

| What | How | Used by |
|---|---|---|
| **Test layer** | A hosted point Feature Layer you own, with a `STATUS` text field holding `OPEN` / `CLOSED`, 3–5 points, and a uniqueValue renderer on `STATUS` (two picture-marker or simple-marker symbols). Share it to *Everyone* for the public-layer run; unshare it for the private-layer run. | §1–§6 |
| **PLI layer** | Create it from any client's PLI tab (**Create PLI Layer**). All clients publish the same schema (`uid`, `latitude`, `longitude`, `cot_type`, `tak_callsign`, `raw_cot_xml`, …), so one PLI layer serves every client. Editing must be enabled (the create path enables it). | §1–§5 write-back |
| **Saved config** | FeatureLink site → **New config** → the test layer's FeatureServer URL. Set a label field and a popup, then **Save**. | every client |
| **Config QR** | In the configurator's QR panel, choose **URL + Config** (Mode 2, `{"v":2,"url":…}`). Do **not** use the *Saved Dataset Link* QR for a plugin: it is a browser link to the configurator, behind sign-in (CONFIG-FORMAT.md, Mode 4). | ATAK |
| **Config file** | Onboarding → FeatureLink → **Download** on the saved config (`GET /api/featurelink/configs/:id/download`, served verbatim from the record's `exported_config`). Also export one `.featurelinkshare` from ATAK's layer **Share** for the file-based clients. | WinTAK, TAKX, CloudTAK |

Record for the run: suite `VERSION`, each client's build, the test layer URL host (not the path),
and which of public/private you tested.

---

## 1. ATAK 5.6 / 5.7

The two trees share the same receiver code (`FeatureLinkDropDownReceiver.java` is identical), so
run this on whichever device you have and note the version.

| # | Do | Code path | Pass when |
|---|---|---|---|
| 1.1 | Add Layer → **Scan Config QR**, scan the Mode 2 QR. | `startQrScan()` → `QrScanDialog` → `applyScannedPayload()` → `QrHelper.parseDisplayConfig()` → `applyScannedDisplayConfig()` → `applyDisplayConfigNow()` (url branch) | The Layers page opens with the layer listed under Public (or Shared Private for a `private:true` config), with a toast "Display config loaded: …". |
| 1.2 | (Variant) Onboarding page on the phone → **Open in ATAK**. | `featurelink://import?config=…` → `ImportConfigActivity` → `IMPORT_CONFIG` broadcast → `confirmExternalConfig()` → `applyScannedPayload()` | Same result as 1.1, after a confirmation that lists the target URL (and warns if the payload changes the PLI endpoint). |
| 1.3 | (Variant) An operational layer QR (`{"v":1,"type":"layer_config",…}`) from another device's share. | `applyScannedConfig()` → `applyScannedLayerConfig()` | Layer added; a `private:true` QR while signed out is refused with "Sign in on Home tab…". |
| 1.4 | Wait for the download (or tap ⬇). | `downloadLayer()` → `ArcGISRestClient.downloadLayerFeatures()` → `buildMarker()` / shape items | One map item per feature. `OPEN` and `CLOSED` render differently; the label field shows; tapping an item shows the popup fields in remarks. |
| 1.5 | Change a feature's `STATUS` in ArcGIS Online, then ↻ (or wait for the interval). | `checkLayerRecurrence()` → `downloadLayer()` | The item's icon changes. A feature deleted in ArcGIS disappears. No duplicate items (UIDs are ObjectID-stable). |
| 1.6 | PLI tab → **Scan QR** on a PLI QR, or Join the PLI layer by URL. | `applyScannedPliEndpoint()` / `applyScannedPliConfig()` | PLI layer URL filled in; "join" selected. |
| 1.7 | Drop a marker, edit its callsign/remarks, long-press → **Send to Feature Layer**. | `FeatureLinkMenuFactory` → `SEND_TO_LAYER` → `handleSendToLayer()` → `ArcGISRestClient.addPliFeature()` (`applyEdits` adds) | Toast "Sent to Feature Layer: <callsign>"; a new row appears in the PLI layer with that `uid`, `tak_callsign` and position. |
| 1.8 | Turn PLI auto-send on, move (or set a manual self position) twice. | `sendPliUpdate()` → `addPliFeature()` once, then `updatePliFeature()` | One row for this device that moves; the row count does not grow per send. |

## 2. WinTAK 5.6

WinTAK has **no QR scanning** (the QR cards are present but disabled). The config reaches it as a
file.

| # | Do | Code path | Pass when |
|---|---|---|---|
| 2.1 | Add Layer → **Upload Display Prefs**, pick the downloaded config or a `.featurelinkshare`. | `OnUploadDisplayPrefs()` → `ImportFeatureLinkShareAsync(requireConsent:false)` → `ShareConfig.Parse()` | Layer listed; status "Received shared layer: …". A `v` newer than this build, a missing URL, or a non-https / private-address URL is refused with a status message and nothing is fetched. |
| 2.2 | (Variant) Have an ATAK user **Share** the layer to this WinTAK contact as a Mission Package. | `FileSystemWatcher` on `%AppData%\WinTAK\attachments\*.featurelinkshare` → `OnShareFileCreated()` → `ImportFeatureLinkShareAsync(requireConsent:true)` | A consent dialog names the file, layer and URL. Declining adds nothing. A private layer on a host other than the signed-in portal always asks, naming the host. |
| 2.3 | Download. | `DownloadLayerAsync()` → `ArcGisFeatureService` query + `DisplayStyleResolver` → `PostFeatureAsCotAsync()` | Same as 1.4. Lines/polygons appear as a first-vertex marker in the resolved stroke colour (documented limitation); the status line counts them. |
| 2.4 | Change a feature's `STATUS` in ArcGIS, wait for the interval. | `CheckLayerRecurrenceAsync()` | Same as 1.5. |
| 2.5 | Home → Join PLI layer by URL (or Create). | `OnJoinPliLayer()` / `OnCreatePliLayerAsync()` | PLI configured. |
| 2.6 | Place a marker, edit it, then **Send Item to PLI Layer** on that row. | `OnSendItemToLayerAsync()` → `ArcGisFeatureService.AddPliFeatureAsync()` | Status names the new ObjectID; row appears in the PLI layer. |
| 2.7 | Enable PLI auto-send. | `SendPliUpdateAsync()` → add once, then `UpdatePliFeatureAsync()` | Same as 1.8. |

**WinTAK 5.7** is a pre-parity fork (`0.9.0-pre`). It receives Mission Package shares (2.2,
`ImportFeatureLinkShareAsync(path)`), downloads (2.3) and sends PLI (2.7), but Upload Display Prefs
and Send Item to Layer are not wired. Record what you ran; do not report 2.1/2.6 as failures there.

## 3. TAKX 5.8

TAKX has **no camera**. It can *show* QR codes for ATAK users but not scan them; configs are pasted
or opened.

| # | Do | Code path | Pass when |
|---|---|---|---|
| 3.1 | Import → paste the Mode 2 JSON (or open the downloaded file / a `.featurelinkshare`). | `FeatureLinkController.importConfig()` → `importConfigNow()` → `applyDisplayConfig()` (Mode 1/2/3) or `applyQrPayload()` (`{"v":1,"type":…}`) | Layer listed. |
| 3.2 | Download. | `downloadLayer()` → `ArcGISRestClient` → `TakxMapBridge` (CoT import via `CotImportHelper`) | One globe marker per feature, icons from the display config's shape/colour or the layer's ArcGIS symbols (ATAK iconsets are not used on TAKX). |
| 3.3 | Change `STATUS` in ArcGIS; wait (15 s check, per-layer interval). | recurrence check → `downloadLayer()` | Same as 1.5; unchanged features are not re-imported. |
| 3.4 | PLI tab → set the PLI layer URL. | `setPliLayerUrl()` | PLI configured. |
| 3.5 | Select an item on the globe → **Send Selected Item**. | `sendSelectedItemToLayer()` → `addPliFeature()` | New row in the PLI layer. |
| 3.6 | Enable PLI auto-send. | `sendPliUpdate()` | Same as 1.8. |
| 3.7 | Share → **Show QR** on the test layer, scan it with ATAK. | `buildShareJson()` / `buildPliQrPayload()` → `QrHelper` | ATAK adds the same layer (closes the loop TAKX → ATAK). |

## 4. CloudTAK

CloudTAK has **no QR scanning** and no deep link. A config arrives by paste, upload, or ATAK's
Mission Package share landing in CloudTAK's Import Manager.

| # | Do | Code path | Pass when |
|---|---|---|---|
| 4.1 | FeatureLink → Add Layer → **Import Config**: paste the Mode 2 JSON, or upload the file. | `AddLayerView.vue` → `applyConfigText(…, 'manual')` / `applyConfigFile()` | Layer listed; message names it. A config that repoints PLI asks first, naming the destination. |
| 4.2 | (Variant) ATAK user **Shares** the layer to a CloudTAK user. | `importIngest.ts`: `GET /api/import?limit=50&sort=created&order=desc` → `GET /api/import/:id/raw` → `zipReader` → `applyConfigText(…, 'auto')` | Within 60 s (or **Check for Shared Configs**), Home shows "Auto-Import: OK". CloudTAK's own Import Manager still shows its "Cannot create tileset" error for that upload; that is expected. |
| 4.3 | Download (⬇). | `layerActions.downloadLayer()` → `arcgisRest.downloadLayerAsCoT()` → `cot.syncLayerMarkers()` / `syncLayerShapes()` | Same as 1.4, including real polylines/polygons. Unclassified features show as unknown (`a-u-G`), not friendly. |
| 4.4 | Change `STATUS` in ArcGIS; wait for the row's interval. | `scheduler.checkLayerRecurrence()` | Same as 1.5. Icons may need the iconset registered on this CloudTAK (`/api/iconset`); a rejected iconset keeps colour/shape styling. |
| 4.5 | PLI tab → join or create the PLI layer. | `PliTab.vue` `doAction()` → `setPliLayerUrl()` (join) / `arcgisRest.createPliFeatureService()` (create) | PLI configured. |
| 4.6 | Draw a point in CloudTAK, edit its name, then **Send Item to Feature Layer**, pick the item and a target layer. | `SendToLayerPicker.vue` → `arcgisRest.addPliFeature()` | Success message; new row in the chosen layer. The token is sent only for a private target layer. |
| 4.7 | Enable PLI auto-send. | `scheduler.sendPliUpdate()` → `addPliFeature()` / `findPliObjectId()` → `updatePliFeature()` | Same as 1.8. CloudTAK's self position is best-effort (README "Known limitation"); if it is unavailable, record "PLI skipped", not a failure. |

## 5. TAK Portal

Portal is where the config is **authored and stored**; it has no TAK map and does not write to
ArcGIS features. Its "edit → write-back" is editing the saved config and the clients picking up the
change.

| # | Do | Code path | Pass when |
|---|---|---|---|
| 5.1 | Configurator → load the test layer URL. | `ConfigSite/assets/configurator/index.html` | Preview shows the features with the layer's renderer. For an ArcGIS Enterprise host see docs/testing/server.md §0.2 (`FEATURELINK_ARCGIS_ALLOWED_HOSTS`). |
| 5.2 | Generate the **URL + Config** QR. | `buildQRPayload()` → `buildUrlConfigExport()` | QR decodes to `{"v":2,"url":…}` with `sym`/`lbl`/`popup`. This is the payload §1.1 scans. |
| 5.3 | Change the `CLOSED` colour, **Save**. | `featurelinkDatasetsAdmin.routes.js` (save; ownership via `canModify()`) → `featurelinkDatasets.service.js` (`exported_config`) | Save succeeds for the creator or an admin; another ordinary user gets a refusal. |
| 5.4 | Onboarding → **Download** again. | `featurelinkDevices.routes.js` `GET /configs/:id/download` | The file carries the new colour. |
| 5.5 | Re-apply on one client per family (ATAK re-scan, WinTAK upload, TAKX paste, CloudTAK import). | §1.1 / §2.1 / §3.1 / §4.1 | ATAK: re-scanning updates the stored display config but keeps the device's own refresh interval. CloudTAK: a manual import applies the new styling to the existing layer and re-downloads it; an automatic (Import Manager) import does not restyle an existing layer. WinTAK: a layer already in the list is reported as a duplicate; remove it and import again to take the new styling. TAKX: record what you see. |

---

## 6. Cross-client results

Fill one row per run. "Write-back" = 1.7/2.6/3.5/4.6 (add) and 1.8/2.7/3.6/4.7 (update).

| Client | Version | Config in (§x.1) | On map (§x.2–3) | Refresh (§x.4) | Send item | PLI update | Notes |
|---|---|---|---|---|---|---|---|
| ATAK 5.6 | | | | | | | |
| ATAK 5.7 | | | | | | | |
| WinTAK 5.6 | | | | | | | |
| WinTAK 5.7 | | | | | n/a | | pre-parity |
| TAKX 5.8 | | | | | | | |
| CloudTAK | | | | | | | |
| TAK Portal | | 5.2 | 5.1 | n/a | n/a | n/a | config edit: 5.3–5.5 |

Then the interop check: open the PLI layer in ArcGIS Online and confirm one row per client that
ran PLI, plus one row per Send-to-layer, each with the expected `source_system` (`ATAK`, `WinTAK`, `TAKX`, `CloudTAK`) and `uid`. Every
client that downloaded the PLI layer as an ordinary layer should show the others' rows.

## 7. What the automated suites already cover

Run these first; they catch most parser regressions without a device.

| Client | Command | Relevant tests |
|---|---|---|
| CloudTAK | `cd CloudTAK/plugin && npm ci && npm run verify` | `importSafety`, `importExclusion`, `cloudtakServerRoutes`, `symbology`, `arcgisRest` |
| WinTAK 5.6 | `dotnet test WinTAK5.6/Tests/FeatureLink.Tests -f net8.0` | `ShareConfigParsingTests`, `ConfigRoundTripTests`, `SettingsXmlParsingTests`, `ArcGisFeatureServiceTests` |
| TAKX 5.8 | `cd TAKX5.8 && ./gradlew build` | see docs/testing/takx.md §0 |
| Config site | `cd ConfigSite && npm ci && npm test` | see docs/testing/server.md |
| TAK Portal | `cd TAKPortal && npm ci && npm test` | `devicesPage`, `patchPortal` |
| Versions | `python3 .github/scripts/check_versions.py` | — |

Not covered by any automated test: the ATAK QR scanner and receiver UI, WinTAK's dock pane and CoT
emission, TAKX's globe bridge, and every live `applyEdits` call. Those are what §1–§5 are for.
