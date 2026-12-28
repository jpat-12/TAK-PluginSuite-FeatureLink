# FeatureLink (TAKX)

A TAKX 5.8 port of the FeatureLink plugin. It signs in to ArcGIS Online / ArcGIS Enterprise,
puts hosted feature layers on the TAKX globe as CoT markers (with each layer's own ArcGIS
symbology, or a FeatureLink display config), keeps them refreshed, streams this station's position (PLI) to a hosted layer, and
reads and writes the same QR / config / `.featurelinkshare` payloads as the ATAK, WinTAK,
CloudTAK and TAK Portal parts of the suite.

> **Status: available.** Version 2.12.13 was confirmed working in TAKX 5.8 on Windows: sign-in,
> layer list, download, auto-refresh and ArcGIS symbology. See [CHANGELOG.md](CHANGELOG.md).

## Install

1. Get `FeatureLink-TAKX-Setup-<version>.zip` (from the release, or build it, see
   [Building](#building)), extract it and run `FeatureLink-TAKX-Setup-<version>.exe`. It needs
   admin rights, finds your `C:\Program Files\TAKX*` folder (or lets you pick it), removes any
   older FeatureLink jar from its `plugins` folder and installs the new one.
2. Restart TAKX, open **Plugins**, select **FeatureLink** and click **Start**. It docks on the
   right.
3. To remove it, use **FeatureLink for TAKX** in Windows *Installed apps*.

No installer? Copy `plugin.featurelink-<version>.jar` into `<TAKX>\plugins` yourself (or run
`Install-FeatureLink.bat` from `FeatureLink-TAKX-<version>.zip`), then restart TAKX and click
**Start**. TAKX has no `.wpk`-style package or in-app plugin import; since TAKX 5.7 every app in
`plugins` is installed automatically.

## What's included

| Feature | How it works on TAKX | Source it was ported from |
|---|---|---|
| ArcGIS sign-in | OAuth2 PKCE in the system browser, redirect caught on `http://localhost:51000-51050/callback/` (same URIs as WinTAK) | `ArcGISAuthManager` / `OAuthHelper` (ATAK), `ArcGisAuthService` (WinTAK) |
| My ArcGIS Layers | Portal search for the user's hosted feature services, with count-only feature totals | `ArcGISRestClient.searchUserLayers` (ATAK, copied as-is) |
| Add layer by URL | Paste a FeatureServer or layer URL | ATAK/WinTAK Add Layer page |
| Features on the globe | One TAKX CoT marker per feature, keyed by the feature's CoT UID. Each feature is imported as a CoT event through TAKX's own CoT importer (`CotImportHelper`), the way network CoT arrives; `MapObjectSpec` + `getOrCreateMapObject` is only a fallback. Unchanged features are not re-imported on refresh. Polylines/polygons use their first vertex, like ATAK | `downloadLayerAsCoT` (ATAK) |
| ArcGIS symbology | The layer's renderer (styling saved on the portal item first, else the service's `drawingInfo`) becomes the marker icons: picture markers (esriPMS, CIM picture markers with embedded images) as-is, simple markers (esriSMS) drawn. Simple, unique-value (classic and grouped, up to three fields) and class-breaks renderers, with the default symbol as fallback | `resolveSymbology` / `AutoSymbology` (ATAK) |
| Display configs | `sym`/`lbl`/`popup`/`cm` from TAK Portal / the configurator: label field, popup → remarks, CoT field mapping, and the configured **shape + color rendered as the marker icon** | `DisplayConfig` (ATAK, copied; shape/size/outline resolvers added) |
| Auto-refresh | Per-layer interval, checked every 15 s; features deleted on the server are removed from the map | `checkLayerRecurrence` (ATAK/WinTAK) |
| Hide / show / remove layers | Switch in the list, "Take off map" and "Remove" on the layer's page (removed ArcGIS layers stay hidden on refresh) | ATAK/WinTAK layer rows |
| PLI auto-send | Reads the TAKX self marker on a timer, adds one row then updates it (`applyEdits`) | `sendPliUpdate` (ATAK) |
| Create PLI layer | CSV upload → publish → enable editing, same schema | `createPliFeatureService` (ATAK, copied) |
| Send item to layer | "Send point" on the My position tab sends whatever is selected on the globe as a one-time snapshot | ATAK radial-menu "Send to Feature Layer" |
| Import configs | Paste or open: FeatureServer URL, TAK Portal saved-dataset link, `{"v":1,"type":…}` QR payloads, Mode 1/2/3 display configs, `.featurelinkshare` files | `applyScannedPayload` (ATAK), `QrHelper` (copied) |
| Share | Save a `.featurelinkshare` file, copy the config JSON, or show a QR code that the ATAK plugin can scan (layer and PLI QR) | `LayerShareHelper`, `QrHelper` (ATAK) |

### Differences from ATAK / WinTAK

- **No camera.** QR codes can be *shown* (for ATAK users to scan) but not scanned; paste the
  JSON or open the file instead.
- **No radial-menu hook.** The TAKX API's map-object popup menu belongs to device plugins, so
  "send to layer" works on the current globe selection from the My position tab instead.
- **No ATAK iconsets.** TAKX can't load ATAK iconsets, so a display config's iconset icons
  (`up` / `is`+`ic`) aren't used and auto-iconset zips aren't generated. Instead TAKX draws the
  layer's ArcGIS symbols directly, which is what an auto-iconset would have shown. Vector-only
  CIM symbols and picture markers whose image is only a remote URL keep the CoT-type symbol.
- **Sharing is file based.** Mission Package send-to-contact is not wired up; the share file is
  the same `.featurelinkshare` JSON ATAK and WinTAK send, so it can be passed along any way.
- Settings are per user, not per TAKX project: `~/.takx/FeatureLink/settings.json` (layers,
  PLI) and `auth.json` (portal, username, refresh token; owner-only permissions where the OS
  supports it). No password or access token is ever written to disk.

## ArcGIS OAuth app

Sign-in uses the FeatureLink ArcGIS app (client ID `RXtGmClVuYd1Sp7d`, shared with the ATAK and
WinTAK builds). For desktop sign-in that app must list the loopback redirect URIs
`http://localhost:51000/callback/` … `http://localhost:51050/callback/` (the WinTAK port needs
the same ones). You can enter a different client ID, for example for an ArcGIS Enterprise
portal, on the account page.

## Building

### Installing without Gradle

TAKX has no WinTAK-style `.wpk` package and no in-app "import a plugin" feature: per the TAKX
5.8 SDK a plugin is one jar in `<TAKX install>/plugins` (data-package import only carries map
data, preferences and TAK Server connections). Since TAKX 5.7 every app in that folder is
installed automatically, so after the jar is in place you only press **Start**.

- **Windows installer (easiest):** `./gradlew takxInstaller` builds
  `build/dist/FeatureLink-TAKX-Setup-<version>.exe` with NSIS (`makensis` must be on the PATH;
  the task is skipped otherwise). It finds `C:\Program Files\TAKX*` (or asks), replaces any
  older FeatureLink jar in `plugins`, and registers an uninstaller under Windows Installed apps.
  Source: `installer/FeatureLink-TAKX.nsi`. `./gradlew takxInstallerZip` also wraps it in
  `FeatureLink-TAKX-Setup-<version>.zip` for browsers that block a bare `.exe`.
- **Zip:** `./gradlew build` also makes `build/dist/FeatureLink-TAKX-<version>.zip`, which holds the jar, an
`Install-FeatureLink.bat` that copies it into your TAKX `plugins` folder (asks for admin rights,
finds `C:\Program Files\TAKX*`, or takes a folder argument), and a short README. After it runs,
restart TAKX, select FeatureLink in the Plugins panel and click **Start**.

### Building

Requirements: JDK 17. A newer JDK can run Gradle, but JDK 17 must be installed too: TAKX refuses jars that newer ones compile. Gradle comes from the wrapper.

```bash
cd TAKX5.8
./gradlew build                                   # jar in build/libs/plugin.featurelink-<version>.jar
./gradlew install -PtakxInstallDir="C:/Program Files/TAKX-CIV"   # build + copy to TAKX's plugins folder
```

The build looks for `<takxInstallDir>/load/platform-5.8.0.jar`, exactly like the SDK's offline
Raven sample:

- **TAKX found:** it compiles against the jars in your TAKX installation (`load/`, `lib/`,
  `modules/gov/tak/kernel/main`). Set the folder with `-PtakxInstallDir=…` or in
  `gradle.properties`. If your TAKX has other kernel/WorldWind versions, update
  `takKernelVersion` / `worldwindVersion` there (the jar names in those folders tell you).
- **TAKX not found** (CI, or a machine without TAKX): it compiles against `takx-api-stubs/`, a
  small set of compile-only classes written from the TAKX 5.8.0 javadoc that declare only what
  FeatureLink uses. The jar is identical in content, but treat it as untested until it has run
  inside TAKX. Add `-PuseStubs` to force this mode.

The plugin jar bundles `org.json` and ZXing `core` in its `lib/` folder (TAKX gives each plugin
a clean classpath). Everything TAKX provides is `compileOnly`.

`./gradlew test` runs the unit tests against a fake ArcGIS server and a fake map: layer
download and refresh, display-config styling, ArcGIS renderer symbology, the CoT import event, Mode 1/2 imports, share round trip, QR payloads,
PLI add-then-update, send selected item, settings persistence, and the OAuth loopback.

## Using it

1. Start TAKX, open **Plugins**, and start **FeatureLink** (it docks on the right).
   The line at the bottom of the panel shows what happened last, including how many features
   are on the map and the first error TAKX reported, if any. A problem stays there until you
   close it or do something else.
2. Click the account button (top right), then **Sign in with ArcGIS**. Your hosted layers appear
   in the **Layers** tab. Click a layer's download button to put it on the map.
3. **Add layer** takes a FeatureServer URL, pasted config JSON or a TAK Portal link, or
   **Open file** for a `.featurelinkshare` / exported config. TAK Portal's **Open in TAKX**
   button downloads that file; TAKX doesn't pick it up on its own, so open it here.
4. The switch shows or hides a layer. Click a layer for its page: refresh interval, update, share
   (file, code, config, link), take off map and remove.
5. **My position** tab: **Paste the team's link** (a PLI layer URL or an invite) or **Start a new
   team**, then turn the switch on. TAKX needs a self position (GPS or a manually set location).

## Code map

```
src/main/java/com/featurelink/takx/
  FeatureLinkAppPlugin.java     @AppPlugin: docks the panel, wires everything (TAKX API)
  FeatureLinkController.java    all behavior; no Swing or TAKX imports
  arcgis/                       REST client + layer model (copied from ATAK), PKCE, loopback sign-in
  config/                       DisplayConfig, QrHelper, LayerShareHelper (copied from ATAK), SettingsStore
  map/                          MapBridge interface, TakxMapBridge (TAKX API), CotXml (CoT import event),
                                RendererSymbols (ArcGIS renderer -> icons), MarkerIconFactory
  ui/                           Swing panel. FeatureLinkPanel holds the tabs and pages (*Page), Theme the
                                colors and font, Ask the dialogs, LayerText the wording. Components paint
                                themselves, so TAKX's own look and feel is never changed
  util/                         android.graphics.Color / android.util.Log stand-ins
takx-api-stubs/                 compile-only TAKX 5.8.0 API stubs (never shipped)
```

Files copied from `ATAK5.6/` say so in their class comment. Keep their parsing in sync with
the ATAK copy and [CONFIG-FORMAT.md](../CONFIG-FORMAT.md).

## Troubleshooting

- **"N of M on map … first error: …"** in the status line: TAKX rejected some markers; the
  text after "first error" is TAKX's reason. More detail is in TAKX's `raptor.log`
  (search for `FeatureLink`, `TakxMapBridge` or `Could not place feature`).
- **Plain CoT symbols instead of the layer's icons:** the layer's renderer uses symbols TAKX
  can't draw (see the differences above), or the renderer could not be read; the log line
  `Symbology for <layer>` says which.
- **"App Failed to Start" with `NoSuchMethodError`:** the jar was built against stubs that no
  longer match TAKX. Check it as described below.
- Stopping the app removes its markers; starting it again restores layers that were on the map.

### Checking the stubs against the real API

`takx-api-stubs/` only needs to compile, so a wrong return type or parameter type in a stub still
builds and then fails inside TAKX with `NoSuchMethodError` at Start. Before shipping a stub-mode
build, check every TAKX call the compiled plugin makes against the javadoc from the SDK:

```bash
./gradlew classes
python3 tools/check_takx_api.py path/to/deployment-5.8.0-javadoc.jar
```

It exits non-zero and prints the javadoc's real descriptor for any mismatch.

