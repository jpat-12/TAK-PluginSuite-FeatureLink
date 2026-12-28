# FeatureLink (WinTAK)

A WinTAK 5.6 port of the ATAK **FeatureLink** plugin (`com.atakmap.android.featurelink.plugin`,
Android side currently at v2.6.22). Signs in to ArcGIS Online/Portal via OAuth2 PKCE, browses and
syncs ArcGIS Feature Layers to the map as CoT markers, and sends this device's Position Location
Information (PLI) to a designated ArcGIS Feature Layer on a timer.

This is a **scaffold + core sync** port — see "What's deferred" below for the ATAK features
intentionally left out of this pass, and "The panel" for how it looks and where it differs from ATAK.

---

## What this port includes

- **OAuth2 PKCE sign-in** (`Services/ArcGisAuthService.cs`) — ported from `ArcGISAuthManager` +
  `OAuthHelper`. Redirect capture uses a local loopback `HttpListener` and the system browser
  instead of ATAK's in-app WebView (see "OAuth redirect mechanism" below).
- **Layer browse/download** (`Services/ArcGisFeatureService.cs`) — ported from
  `ArcGISRestClient`: `SearchUserLayersAsync`, `FetchLayerInfoAsync`, `QueryFeatureCountAsync`,
  `DownloadLayerAsCotAsync`, each downloaded feature converted to a `CotEvent` and posted via
  `ICotMessageSender.Process()`.
- **PLI auto-send** — a 30-second timer builds a CoT-style feature from `ILocationService` and
  posts/updates it on the configured ArcGIS Feature Layer via `applyEdits`
  (`AddPliFeatureAsync`/`UpdatePliFeatureAsync`), and `CreatePliFeatureServiceAsync` ports the
  ATAK plugin's "Create New Layer" CSV-upload-then-publish flow.
- **Layer auto-refresh** — each layer's `RecurrenceInterval`/`RecurrenceUnit` is honored by a
  15-second polling timer, mirroring `checkLayerRecurrence()`. After WinTAK starts, every downloaded
  layer is updated once, whatever its interval, because WinTAK does not keep the markers.
- **Persistence** (`Services/SettingsStore.cs`) — layer list, PLI config, and excluded-private-URL
  list as XML at `%AppData%\WinTAK\FeatureLink\settings.xml`; ArcGIS refresh-token state as a
  separate DPAPI-encrypted blob at `%AppData%\WinTAK\FeatureLink\tokens.bin` (never plaintext).
- **The panel** (`Views/FeatureLinkView.xaml`) — tabs Layers, Packages and My position, and pages for
  one layer, adding a layer, and account and settings. See "The panel" below.

## What's deferred

- **QR code sharing/scanning** (`QrHelper`/`QrScanDialog` on the ATAK side) — not in the panel. A team
  is joined with its link instead: **Copy link** on the My position tab, **Paste a link** on the other
  side. To implement: add a QR encode/decode library (ZXing.Net is the .NET equivalent of the ATAK
  plugin's `com.google.zxing:core` dependency), reuse `ArcGisFeatureService`'s URL/JSON shapes, and
  reuse `SettingsStore.FeatureLinkSettings` for the round-trip payload — most of the plumbing
  (`applyScannedConfig`, `buildPliPayload` in `QrHelper.java`) is a fairly direct port once QR
  encode/decode exists on the .NET side.
- **"Show only" filter** — ATAK's one-layer page can filter a layer; WinTAK has no filter.
- **Radial-menu "send to layer" — built via a different entry point.** No native context-menu
  extension point or scene-wide "item selected" service exists anywhere in the reviewed WinTAK
  SDK assemblies (checked `WinTak.Framework.dll`/`WinTak.Common.dll`/`WinTak.Graphics.dll`/
  `WinTak.CursorOnTarget.dll` — the `[Button]`/`[MenuButton]` attributes only cover the ribbon,
  not per-item map actions, and `MapMarker.IsSelected`/`IsSelectedChanged` only fire for items
  this plugin itself creates). Rather than right-clicking a map item, the My position tab's
  "Send a map item to your team" lists everything recently observed going out over the network — via
  `ICommunicationService.PreviewCotBroadcast`, which fires for every outgoing CoT message
  regardless of origin (`Models/RecentCotItem.cs`) — and sends the picked one to the configured
  PLI layer via the same `AddPliFeatureAsync()` call `handleSendToLayer()` uses on the ATAK side
  (always a plain add, matching ATAK's one-time-snapshot semantics, never tracked for update the
  way this device's own PLI position is).
- **TAK Portal handoff ("Open in WinTAK") — receiving end built (T-617).** Two routes, both
  through the same parse/URL-check/consent path as a received share: paste a TAK Portal
  `featurelink://import?config=…` link into the box on the Add a layer page, or let the browser on the
  WinTAK machine download a `.featurelinkshare` file into the Downloads folder, which the plugin
  watches (`ViewModels/FeatureLinkDockPane.Handoff.cs`, `Services/ImportLink.cs`) and always
  asks about before adding. TAK Portal's **Open in WinTAK** button (T-53) downloads the
  config under that name; its plain **Download** still gives a `.json` that **Open a file**
  imports. WinTAK is in long-term support, so TAK Portal recommends TAKX first. The protocol-handler
  route stays blocked for the reason below.
- **Send an edited feature back to its layer — built (T-618).** Each row of the feature
  list on a layer's page has a send button, and the Layers tab has **Pick the marker on the map** (the same
  click-to-pick mode as the data-package selection, since there is still no per-item context
  menu). The plugin reads the marker's current position, name and remarks, compares them with
  what it plotted, and after a confirmation sends an `applyEdits` update keyed by object id:
  the point position (points only), and the name/remarks only when each came from exactly one
  column (`Services/FeatureEdits.cs`). The marker members are read by reflection
  (`Position.Latitude/Longitude`, `Title`/`Name`, `Remarks`) and are **not confirmed against the
  5.6 SDK**: if WinTAK exposes them under other names the plugin says it could not read the
  marker and sends nothing.
- **Deep-link import from TAK Portal** (`OAuthCallbackActivity`, `ImportConfigActivity`,
  `IMPORT_CONFIG` intent) — **investigated and blocked.** Reflected `WinTAK.exe` itself (not
  just the plugin SDK) looking for a single-instance/URI-activation mechanism a registered
  `featurelink://` protocol handler could hand off to; found `MainWindow.HandleStartupArguments()`
  but no named-pipe/mutex/second-instance-forwarding logic anywhere in the executable. Registering
  the protocol without that would just launch a second, separate `WinTAK.exe` process per click
  rather than delivering the link to an already-running session — not worth building as-is.
- **`DisplayConfig` symbology mapping — icon/color/label/popup now ported.** `Services/
  DisplayStyleResolver.cs` mirrors `DisplayConfig.resolveIconsetPath()`/`resolveColor()`/
  `resolveLabel()`/`buildRemarks()` against the compact `sym`/`lbl`/`popup` JSON a received share
  carries (`ArcGisLayer.SymJson`/`LblJson`/`PopupJson`). Icon resolution posts a `<usericon
  iconsetpath="...">` CoT detail (matching ATAK's wire shape exactly); color has no CoT-detail
  equivalent so it's applied directly via `WinTak.Graphics.MapMarker.Color` post-creation (found
  reflecting the SDK, same technique as the marker-removal/visibility fixes below).
  `cotMapping` (custom uid/type/callsign/remarks field mapping) is still not ported.
- **Layer share via Mission Package — now built both ways.** `ICommunicationService.
  SendMissionPackage(List&lt;string&gt; contactUids, FileInfo, string name, bool)` (found
  reflecting `WinTak.Common.dll`, no reviewed sample exercises it) sends a layer's
  `.featurelinkshare` JSON — built by `BuildShareConfigJson()`, the same compact shape
  `LayerShareHelper.java` produces, reusing this layer's own `SymJson`/`LblJson`/`PopupJson`
  verbatim — to a contact picked via `WinTak.Net.Contacts.IContactService.AllContacts` and a new
  `Views/ContactPickerWindow.xaml` (WinTAK has no built-in list-selection dialog equivalent to
  `AlertDialog.setItems()`). Receiving was already built earlier (the Mission Package folder
  watcher in `FeatureLinkDockPane`).
- **"Open a file"** on the Add a layer page — built. Opens a
  `System.Windows.Forms.OpenFileDialog` and runs the picked file through the same
  `ImportFeatureLinkShareAsync()` the receive-side folder watcher uses — the manual counterpart
  to that automatic path.

## The panel

- `Views/Look.xaml` holds the colors, fonts and control styles, `Views/Icons.xaml` the line icons and
  marker shapes as vector paths. Each view merges them into its own resources. They must never go into
  `Application.Resources`, which would restyle WinTAK and the other plugins in it.
- The font is Overpass (SIL Open Font License, `Assets\Fonts\OFL.txt`), built into the DLL. Names in
  scripts it doesn't cover fall back to Segoe UI. The icons are from Lucide (ISC and MIT, both in
  `Icons.xaml`).
- The symbols beside a layer's name come from its display config, or else from the renderer ArcGIS
  publishes (`Services/LayerSymbols.cs`). They are not saved, so after a restart they appear once the
  layer has been updated, which happens by itself within about 15 seconds of the panel loading. "On map" is likewise only said for markers plotted since WinTAK started
  (`Services/PanelText.cs`).
- Questions are asked in FeatureLink's own window (`Views/MessageWindow.xaml`, opened only by
  `DialogService`). Enter never presses a button that removes something or accepts a received layer.
- Names of layers, contacts, files and teams come from other people and are only bound as text.
- Sign-in opens the system browser. ATAK shows ArcGIS's page inside the plugin; WinTAK has no embedded
  browser control this project can use without another dependency (`Services/ArcGisAuthService.cs`).

## Known limitations

- **`ILocationService` shape is inferred, not fully documented.** Its use here (`PositionChanged`
  event, `GetGpsPosition()`, `HasConnections`, `GetPositionDocument()`) is copied from the one SDK
  sample that touches self-location (`VideoStream/VideoStreamDockPane.cs`). It exposes no
  team/group-color or CoT `how` directly, but `GetSelfCotEvent()` returns WinTAK's own actual self
  CoT event — its `<__group>` detail (`GetDetailAttribute("__group","name"/"role")`) and `How`
  carry the same information ATAK's self-marker meta strings do, so `SendPliUpdate()` now pulls
  `group_name`/`group_role`/`how` from there instead of sending blanks/a hardcoded `"m-g"`.

### Resolved this pass (previously listed here)

Per-item map visibility, marker removal on shrinking feature sets, and marker color/icon/label/
popup styling were all previously blocked on "no confirmed WinTAK API." Reflecting the SDK
assemblies (`WinTak.Graphics.dll` in particular) turned up real, usable APIs for all of them:
`IMapItemFinderService.GetMapItem(uid)` returns a `WinTak.Graphics.MapItem`/`MapMarker`, whose
`.Visible`, `.Dispose()`, and `.Color` properties are exactly what ATAK's `Marker.setVisible()`/
`removeItem()`/`setColor()` do. No reviewed SDK sample exercises any of these three — same caveat
as the Mission Package APIs above — but the type shapes are unambiguous.

---

## Requirements

- WinTAK 5.6.0.151 or later
- An ArcGIS Online or ArcGIS Enterprise Portal account with permission to create hosted feature
  layers (only needed for **Start a new team** on the My position tab — **Paste a link** only
  needs an existing layer URL with edit access)

---

## Developer Setup

### Prerequisites

- Visual Studio 2022
- .NET Framework 4.8
- WinTAK 5.6.0.151 installed at `D:\Apps\`
- Newtonsoft.Json 13.0.3 (NuGet — restore via `packages.config`)

### SDK DLLs

The `libs\` folder is git-ignored. Copy the following files from your WinTAK installation
(`D:\Apps\`) into `libs\`:

```
TAK.Engine.dll
WinTak.Framework.dll
WinTak.Common.dll
WinTak.CursorOnTarget.dll
WinTak.Net.dll
WinTak.Graphics.dll
WinTak.Display.dll
WinTak.MissionPackages.dll
Prism.dll
Prism.Mef.Wpf.dll
Prism.Wpf.dll
```

### Assets

In `Assets\`:

- `Assets\Large.png` — 256×256, used for the ribbon button's large icon and the `.wpk` package icon
- `Assets\Small.png` — 32×32, used for the ribbon button's small icon
- `Assets\Fonts\` — the panel's font and its license

### ArcGIS OAuth application

The OAuth client ID reused from the ATAK build (`RXtGmClVuYd1Sp7d`) will only work for sign-in
once its registered redirect-URI allowlist includes a loopback URI (e.g.
`http://localhost:51000/callback/` through `http://localhost:51050/callback/`, matching the port
range `ArcGisAuthService` scans) — see the design note at the top of
`Services/ArcGisAuthService.cs`. Coordinate with whoever administers that ArcGIS OAuth application
before shipping a build that expects sign-in to work; alternatively, register a separate
"FeatureLink for WinTAK" OAuth application with its own client ID.

### Build

| Configuration | Output |
|---|---|
| `Debug` | Compiles and copies DLL to `D:\Apps\Plugins\` for live testing |
| `Release` | Compiles and produces `bin\Release\FeatureLink-<version>-5.6.0.151.wpk` |

### Releasing a new version

One FeatureLink release carries every app, and a fix raises only the patch number of the apps it changes
([`VERSIONING.md`](../VERSIONING.md) sections 1 and 4).

1. Raise the version: `python .github/scripts/set_version.py wintak5.6 <new version>` from the repo root.
2. Run `nuget restore FeatureLink.sln`, then build Release, x64. The build stops if the package lacks
   `Newtonsoft.Json.dll`.
3. Import the new `.wpk` from `bin\Release\` in WinTAK on a PC without Visual Studio, and open FeatureLink.
4. Attach the `.wpk` to the draft GitHub release for the tag `v<version>`, next to the files of the other
   apps, and run the **Release** workflow.

---

## License

Copyright 2026 Jonathan Pattara

Licensed under the [Apache License, Version 2.0](LICENSE).
