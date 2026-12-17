# Testing — TAKX 5.8 plugin

Component: [`TAKX5.8/`](../../TAKX5.8/). Usage and troubleshooting:
[`TAKX5.8/README.md`](../../TAKX5.8/README.md).

## 0. Desk checks (no TAKX needed)

```bash
cd TAKX5.8
./gradlew build                      # unit tests, jar, zip
./gradlew takxInstallerZip           # NSIS installer (skipped without makensis)
python3 tools/check_takx_api.py <deployment-5.8.0-javadoc.jar>   # every TAKX call vs the javadoc
```

Expected: all JUnit tests pass, and the checker prints `0 mismatch(es)`.

## 1. Install

1. Extract `FeatureLink-TAKX-Setup-<version>.zip` and run the `.exe`. It should find
   `C:\Program Files\TAKX*`, replace any older `plugin.featurelink-*.jar` in `plugins`, and add
   **FeatureLink for TAKX** to Windows *Installed apps*.
2. Restart TAKX → **Plugins** → **FeatureLink** → **Start**. The panel docks on the right with
   no "App Failed to Start" dialog.

## 2. Sign-in and layers

1. Account button → **Sign in with ArcGIS**; finish in the browser. The browser tab should say
   sign-in is complete, and **Layers → My ArcGIS Layers** should fill.
2. Click ⬇ on a point layer. Status line: `Downloaded <layer> (N features)`; the row shows
   `N on map`.
3. **Symbology:** markers show the layer's ArcGIS icons (picture markers or colored shapes, per
   value), not plain CoT boxes. Try a unique-value layer and a single-symbol layer.
4. **Display config:** apply a TAK Portal config with shape/color styling; its shapes win over
   the renderer.
5. Edit or delete a feature in ArcGIS; after the refresh interval the marker moves or goes away.
6. Eye button hides/shows the layer's markers; **Take off map** removes them; **Stop** in the
   Plugins panel removes all FeatureLink markers, **Start** brings back layers that were on.

If markers fail, the status line reads `N of M on map, F failed; first error: …` — record that
text and the `FeatureLink`/`TakxMapBridge` lines from TAKX's `raptor.log`.

## 3. PLI and send

1. **PLI** tab: create a PLI layer or paste one, tick **Auto-send**, set a self position. A row
   appears in the layer and then updates in place.
2. Select an item on the globe → **Send Selected Item**; one row is added.

## 4. Interop

1. Share a layer from TAKX as `.featurelinkshare`, open it on ATAK/WinTAK/CloudTAK, and the
   reverse.
2. Show a layer QR in TAKX and scan it with ATAK.

## Known gaps — not defects

No QR scanning, no radial menu, no contact send, ATAK iconsets not used, vector-only CIM
symbols keep the CoT symbol.
