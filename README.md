<div align="center">

# <img src="assets/featurelink-icon.svg" width="72" height="72" align="center" alt=""> TAK-PluginSuite-FeatureLink <img src="assets/try-harder-badge.png" width="72" height="72" align="center" alt="Try Harder">

</div>

FeatureLink connects your team's TAK map to your organization's ArcGIS map. ArcGIS data shows up in
TAK as markers you can use, and positions and points from TAK can be saved back to ArcGIS.
This repo holds the plugin for each TAK app, plus the web tools that set it up.

<div align="center">

<a href="#supported-modules"><img src="https://img.shields.io/badge/Supported%20Modules-14B8A6?style=flat&logoColor=000000" height="20" alt="Supported Modules"></a>&nbsp;&nbsp;<a href="#configuration--install"><img src="https://img.shields.io/badge/Configuration%20%26%20Install-7C3AED?style=flat&logoColor=000000" height="20" alt="Configuration & Install"></a>&nbsp;&nbsp;<a href="https://buymeacoffee.com/jpat"><img src="https://img.shields.io/badge/%E2%98%95_Buy_me_a_coffee-FFD166?style=flat&logoColor=000000" height="20" alt="Buy Me A Coffee"></a>

</div>

## Start Here

**The words used on this page**

| Word | Meaning |
|---|---|
| **TAK** | Team Awareness Kit: map apps that show a team where everyone is. **ATAK** runs on Android, **WinTAK** and **TAKX** on Windows, **CloudTAK** in a web browser |
| **Plugin** | An add-on you install into one of those apps |
| **ArcGIS** | Esri's mapping system. A **feature layer** is one set of map data in it, such as "Road closures" |
| **PLI** | Position Location Information: where a person or vehicle is |
| **CoT** | Cursor on Target: the message format TAK apps use for a point on the map |

**What you need**

- One of the TAK apps above
- An ArcGIS Online or ArcGIS Enterprise account, or the link to a public feature layer (no account needed)

**Which download?** Everything is on the [Releases page](https://github.com/jpat-12/TAK-PluginSuite-FeatureLink/releases).
The version in the file name must match your app's version, or the plugin won't load.

| Your app | What to do |
|---|---|
| ATAK 5.6 to 5.9 | Download the APK with your ATAK version in its name (such as `ATAK-5.7`), then follow [ATAK Plugin](#atak-plugin) |
| WinTAK 5.6 | **Don't use the 2.6.9 `.wpk`:** a file is missing from it, so it probably won't load. Use a newer one if the Releases page has it, or [build it](WinTAK5.6/README.md#releasing-a-new-version). Import it in WinTAK's Plugin Manager and restart WinTAK. WinTAK is in long-term support: FeatureLink still gets updates there, but use TAKX 5.8 for new desktop set-ups |
| TAKX 5.8 | No download on the Releases page yet. Build the installer from [`TAKX5.8/`](TAKX5.8/README.md) |
| CloudTAK | Your server's administrator installs it: see [CloudTAK Plugin](#cloudtak-plugin) |

The source code here is newer than the latest release, so some features described below aren't in the downloads yet.

**Your first layer in ATAK:** open FeatureLink, tap the person icon, tap **Sign in to ArcGIS**, then go back to
**Layers**. Your layers are listed there. For a public layer, tap **Add layer** and paste its link instead.

## What It Looks Like

**The setup page:** give each kind of point its own symbol, and see it on the map before you send it to TAK.

![The FeatureLink setup page on step 3, Symbols: a list of point types with their symbols beside a map of 48 points](docs/images/setup-page.png)

*The real page with a made-up layer on a made-up map.*

**In ATAK:** your layers, one layer's page, and sharing your position with a team.

![Four FeatureLink pages in ATAK: Layers, one layer, joining a team, and sending a position to a team](docs/images/atak-pages.png)

*The real ATAK pages, drawn on a computer with made-up layers. The first is shown with large text.*

**In TAKX:** the same layers, adding one, and sharing one.

![Three FeatureLink pages in TAKX: Layers, Add layer and Share](docs/images/takx-pages.png)

*The real TAKX pages, drawn outside TAKX with made-up layers. WinTAK has the same look. CloudTAK and WebTAK still look different.*

## How It All Fits Together

```mermaid
flowchart LR
    ESRI["<b>Esri ArcGIS</b><br/>hosted feature layer<br/>or saved web map"]
    CFG["<b>Configuration</b><br/>TAK Portal Display Configurator,<br/>ArcGIS sign-in, or a pasted URL"]
    DELIVER["<b>Delivery</b><br/>QR scan - TAK Portal link - paste URL"]
    TAK["<b>FeatureLink Plugin</b><br/>ATAK - WinTAK - CloudTAK - TAKX"]
    FIELD["<b>On the Map</b><br/>styled layers + auto-generated icons"]
    PLI["<b>PLI &amp; Share</b><br/>shared position layer, CoT to the team"]
    WB["<b>Edits + PLI Write Back</b><br/>map items and position history<br/>pushed to the hosted layer"]

    ESRI --> CFG --> DELIVER --> TAK
    TAK --> FIELD
    TAK --> PLI
    TAK -.-> WB
    WB -.-> ESRI

    classDef esri fill:#DBEAFE,stroke:#2563EB,color:#0B1220;
    classDef cfg fill:#EDE9FE,stroke:#7C3AED,color:#0B1220;
    classDef tak fill:#FEF3C7,stroke:#D97706,color:#0B1220;
    classDef field fill:#DCFCE7,stroke:#16A34A,color:#0B1220;
    classDef wb fill:#FFE4E6,stroke:#E11D48,color:#0B1220;

    class ESRI esri;
    class CFG,DELIVER cfg;
    class TAK tak;
    class FIELD,PLI field;
    class WB wb;
```

<p align="center"><em>Esri holds the data - a config says how it should look - the plugin puts it on
the EUD - edits and PLI flow back to the same layer.</em></p>

## What Makes It Different

FeatureLink isn't the only way to get Esri data into TAK. The short version: most
of the alternatives **render ArcGIS data as a layer**, server-side or natively.
FeatureLink turns it into **CoT map items the operator owns** - and, uniquely,
pushes edits and position history **back** to the hosted layer from the device.

| | **FeatureLink** | **ArcGIS Content Services**<br/>(PAR Gov / Esri plugin) | **infra-TAK ArcGIS Configurator**<br/>([takwerx/infra-TAK](https://github.com/takwerx/infra-TAK)) | **CloudTAK ETL / Node-RED bridges**<br/>([dfpc-coe](https://github.com/dfpc-coe/CloudTAK)) |
|---|---|---|---|---|
| **Runs where** | On the EUD (plugin) | On the EUD (plugin) | On the server (console) | On the server |
| **Data lands as** | **CoT map items** - real markers you can share, edit, drop into a Data Package | Native map overlay (GL-rendered feature/raster layers in Overlay Manager) | TAK **DataSync feed** pushed to every client | CoT into a Data Sync mission |
| **Write back to ArcGIS** | ✅ send map items + **PLI history** to a hosted layer from the device | Partial - `addFeatures`/`deleteFeatures` and ArcGIS **Mission Server** location tracks | ❌ read-only | ❌ read-only (one-way ETL) |
| **Imagery / basemaps** | ❌ feature services only | ✅ tiled + dynamic Map/Image Services, KML, Shapefile | ❌ | ❌ |
| **Enterprise auth** | ArcGIS OAuth2 (PKCE) | ✅ broadest - OAuth2, PKI/cert, SAML, IWA/NTLM, token | Server-side creds | Server-side creds |
| **Styling control** | Display configs - symbology, labels, popups, **auto-generated iconsets** shared across platforms | Reads the layer's own renderer | Per-feature-class polygon styling, coded-value labels | Whatever the ETL author codes |
| **Per-user setup** | Sign in, or scan a QR / open a link | Sign in per server | **None** - admin configures once, everyone gets it | **None** |
| **Platforms** | ATAK, WinTAK, CloudTAK, TAKX, TAK Portal | ATAK | Any client on that server | Any client on that server |
| **Needs server infra** | ❌ | ❌ | ✅ an infra-TAK console | ✅ CloudTAK / Node-RED host |

**Pick FeatureLink when** field users need to *contribute* to ArcGIS - collecting
points, sending map items to a layer, streaming PLI into a shared position layer -
or when each user needs a different set of layers without an admin in the loop.

## Supported Modules

| Folder | What it is | Status |
|---|---|---|
| [`ATAK5.6/`](ATAK5.6/) | FeatureLink ATAK plugin, built against ATAK-CIV 5.6.0 | Available - see [`ATAK5.6/README.md`](ATAK5.6/README.md) |
| [`ATAK5.7/`](ATAK5.7/) | FeatureLink ATAK plugin, built against ATAK-CIV 5.7.0 | Available - see [`ATAK5.7/README.md`](ATAK5.7/README.md) |
| [`ATAK5.8/`](ATAK5.8/) | FeatureLink ATAK plugin, built against ATAK-CIV 5.8.0 | New, not yet run in ATAK - see [`ATAK5.8/README.md`](ATAK5.8/README.md) |
| [`ATAK5.9/`](ATAK5.9/) | FeatureLink ATAK plugin, built against ATAK-CIV 5.9.0 | New, not yet run in ATAK - see [`ATAK5.9/README.md`](ATAK5.9/README.md) |
| [`CloudTAK/`](CloudTAK/) | FeatureLink CloudTAK plugin | In development - see [`CloudTAK/README.md`](CloudTAK/README.md) |
| [`ConfigSite/`](ConfigSite/) | FeatureLink's own website at `featurelink.<your domain>`: sign in with Authentik, make your own layer configs, and share them if you're an admin | New, not yet run on a live server - see [`ConfigSite/README.md`](ConfigSite/README.md) |
| [`TAKPortal/`](TAKPortal/) | The TAK Portal page where people add configs to their device | Available - see [`TAKPortal/README.md`](TAKPortal/README.md) |
| [`WinTAK5.6/`](WinTAK5.6/) | FeatureLink WinTAK plugin, WinTAK 5.6.x port | In development - see [`WinTAK5.6/README.md`](WinTAK5.6/README.md) |
| [`WinTAK5.7/`](WinTAK5.7/) | FeatureLink WinTAK plugin, WinTAK 5.7.x port | Same code and features as 5.6, not yet loaded in a real WinTAK 5.7. New set-ups: use TAKX 5.8 - see [`WinTAK5.7/README.md`](WinTAK5.7/README.md) |
| [`TAKX5.8/`](TAKX5.8/) | FeatureLink TAKX plugin, built against the TAKX 5.8.0 plugin API, with a Windows installer | Available - confirmed in TAKX 5.8. See [`TAKX5.8/README.md`](TAKX5.8/README.md) |
| [`WebTAK/`](WebTAK/) | FeatureLink for WebTAK: layers on the map, editing, sending TAK items and positions | Built, not yet run in a real WebTAK. CloudTAK is the more proven choice in a browser |
| [`Infra-TAK/`](Infra-TAK/) | Display Configurator - infra-TAK console module for building FeatureLink display configs (symbology/labels/popups) with QR export | **Deprecated & not supported** - see [`Infra-TAK/README.md`](Infra-TAK/README.md) |

## Configuration & Install

FeatureLink has two halves: a **config source** (where display configs, symbology,
and layer setup get built) and the **plugins** that consume them in the field. Start
with whichever config source your team already runs, then set up the plugin for
your platform below.

### Choose Your Configuration Type

There are several ways to get a feature layer onto your EUD:
Personal recommendation - TAK Portal Link & Map-Based Config are the easiest, especially for orgs that use Esri a lot.

| # | Method | How it works | Notes |
|---|---|---|---|
| 1 | **Sign into ArcGIS** | Sign into your ArcGIS Portal account in the plugin - every layer you own, public or private, shows up automatically on the **Layers** page. | Simplest option - no config building required. |
| 2 | **QR Code Config** | Build a styled config on the FeatureLink site, then scan the code from **Layers > Add layer**. | Doesn't work for layers needing a large styling palette - the QR payload has a size limit. |
| 3 | **TAK Portal Link** | From TAK Portal's sidebar: **Onboarding > FeatureLink > Open in ATAK**. On a desktop, **Open in TAKX** downloads the config for **+ Add Layer > Open file…** in the plugin. | Shows your own configs and the ones an admin shared with you. Make them on the FeatureLink site first. TAKX 5.8 is the recommended desktop client. **Open in WinTAK** is there for computers that still use it (WinTAK is in long-term support). |
| 4 | **Map-Based Config** | Styling is read directly from a saved Web Map. | |
| 5 | **Single FeatureLayer Import** | Styling is read directly from the feature layer, or the user is prompted for it. | Picture-marker (`esriPMS`) icons in the layer's renderer are auto-generated into a matching ATAK iconset **on-device, no server round-trip** — so custom marker icons render without any manual icon work, and match across platforms. *New; not yet field-tested. See [AUTO-ICONSET-SPEC.md](AUTO-ICONSET-SPEC.md).* On **TAKX** the layer's symbols are drawn on the markers directly, no iconset needed. |

> **Auto-generated marker icons (federated, no server).** Methods 4/5 above now read a
> layer's own picture-marker symbols and build a matching ATAK iconset locally on whichever
> platform ingests the link — ATAK, TAK Portal, and (planned) CloudTAK/WinTAK each produce the
> **same** `{uid}/{group}/{filename}` reference for the same source layer, so an icon one device
> places renders identically on another's map with no shared server. The rules that keep the
> platforms in lockstep are frozen in [AUTO-ICONSET-SPEC.md](AUTO-ICONSET-SPEC.md); the rollout
> plan and platform status are in [WebMapFeatureLayer-AutoConfigurator.md](WebMapFeatureLayer-AutoConfigurator.md).
> Currently implemented on **ATAK** and **TAK Portal** (FeatureServer/layer URLs; Web Map link
> resolution and CloudTAK/WinTAK are pending). Not yet validated on live hardware.

> <details>
> <summary><strong>FeatureLink site and TAK Portal setup</strong></summary>
>
> On a server with Docker, Caddy and Authentik, as
> [infra-TAK](https://github.com/jpat-12/infra-TAK) sets up:
>
> ```bash
> git clone https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git
> cd TAK-PluginSuite-FeatureLink
> sudo bash ConfigSite/install.sh     # the site, at featurelink.<your domain>
> sudo bash TAKPortal/install.sh      # the "add to my device" page in TAK Portal
> ```
>
> Both are safe to run again, and that is also how you update. Saved configs from the older TAK
> Portal module are brought over. See [`ConfigSite/README.md`](ConfigSite/README.md) for who can do
> what, settings and backups.
>
> </details>

> <details>
> <summary><strong>InfraTAK Setup</strong></summary>
>
> Adds a **FeatureLink Display Config** link to an existing
> [infra-TAK](https://github.com/jpat-12/infra-TAK) console. On the infra-TAK
> console host, as root - this uses a sparse, partial clone so the console only
> pulls down `Infra-TAK/`, not the ATAK/WinTAK plugin folders (Android SDKs,
> gradle caches, keystores - several hundred MB of stuff a console box has no
> use for):
>
> ```bash
> git clone --no-checkout --depth 1 --filter=blob:none \
>   https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git
> cd TAK-PluginSuite-FeatureLink
> git sparse-checkout set Infra-TAK
> git checkout
> cd Infra-TAK
> sudo bash install.sh
> ```
>
> This copies the module into the console's install directory, patches its
> `app.py` to register the module's routes and sidebar link, and restarts the
> console service. See [`Infra-TAK/README.md`](Infra-TAK/README.md) for
> details, updating, and uninstalling. To update later, `git pull` from
> `TAK-PluginSuite-FeatureLink/` (the sparse checkout is sticky) and re-run
> `install.sh`.
>
> This module replaces the old standalone `FeatureLink-DisplayConfig`
> GitHub Pages app, which is now deprecated in favor of running the same
> tool from the console.
>
> </details>

<details>
<summary><h3 style="display:inline">ATAK Plugin</h3></summary>

**[Download the latest release](https://github.com/jpat-12/TAK-PluginSuite-FeatureLink/releases)**

1. On your Android device, download the APK that matches your ATAK version (5.6 or 5.7) and open it to
   install. If Android asks, allow your browser or file manager to install apps.
2. Open ATAK. If it asks whether to load the new plugin, accept. If not, open **Settings > Manage Plugins**
   and enable **FeatureLink**.
3. **Sign into ArcGIS** - tap the person icon in the FeatureLink header, then tap
   **Sign in to ArcGIS** to sign in on ArcGIS's own login page (OAuth).
   Your hosted feature layers then show up in **Layers**.
4. **Share your position (PLI)** - on **My position**, tap **Scan the team's code**,
   **Paste a link** or **Start a new team**, then turn the switch on to start
   sending your position to the team's layer.
5. **Add a layer** - in **Layers**, tap **Add layer**, then either
   **Scan code** or paste a Feature Service URL directly. Pasting a URL now also
   auto-generates the layer's custom marker icons on-device (no manual icon work).
6. **Scan a QR code** - both scan buttons (on Add layer and on My position) accept
   all FeatureLink QR types and open the right page for them.

See [`ATAK5.6/README.md`](ATAK5.6/README.md) for the full QR code schema
reference and building from source.

</details>

<br>

<details>
<summary><h3 style="display:inline">CloudTAK Plugin</h3></summary>

In development. A browser-based Vue3/TypeScript port that runs inside the CloudTAK web UI
itself rather than as a native app - install/enable/disable lifecycle, layer browse/download
with display-config styling, PLI create/join/auto-send, and a "Send to Feature Layer" picker
(replacing ATAK's radial menu) are implemented. Signing into ArcGIS lists every owned layer with
its live feature count (a count-only query - no download until you choose to). Layer configs an
ATAK/WinTAK user **Shares** to a CloudTAK session are auto-imported: the package lands in
CloudTAK's Import Manager and the plugin polls, extracts, and applies it automatically. Sign-in
is the same ArcGIS OAuth2 PKCE flow as the ATAK plugin, opening ArcGIS's hosted login page in a
popup - it redirects to a single fixed relay page rather than this deployment's own origin, so it
works unmodified on any CloudTAK install with no per-deployment ArcGIS app setup (see
[`CloudTAK/README.md`](CloudTAK/README.md) for how). QR scanning is replaced by paste/upload
config JSON, and the share button downloads a `.featurelinkshare` file, since a desktop browser
has no camera-scan equivalent. UI mirrors the ATAK plugin's tabs, section layout, and collapse
behavior rather than being redesigned.

Install into an existing CloudTAK checkout (default `~/CloudTAK`):

```bash
git clone https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git && cd TAK-PluginSuite-FeatureLink/CloudTAK && ./install.sh
```

See [`CloudTAK/README.md`](CloudTAK/README.md) for the full architecture, known limitations,
and more install options (`--pull`, `--remove`, a non-default CloudTAK path). On an infra-TAK
server, follow [its steps there](CloudTAK/README.md#on-an-infra-tak-server). Works with the
CloudTAK 13 and 14 folder layouts.

</details>

<br>

<details>
<summary><h3 style="display:inline">WinTAK Plugin</h3></summary>

In development. The WinTAK 5.6.x port (C#/.NET/WPF/MEF, `.wpk` package) is a scaffold + core
sync pass - ArcGIS OAuth2 PKCE sign-in, layer browse/download-as-CoT, and PLI auto-send are
implemented, with the 3-tab UI laid out to match the ATAK plugin. QR sharing, radial-menu
"send to layer", deep-link import, and display-config symbology mapping are deferred - see
[`WinTAK5.6/README.md`](WinTAK5.6/README.md) for what's included, what's
deferred, and build/deploy instructions. WinTAK 5.7 has its own package, built from the same code: see
[`WinTAK5.7/README.md`](WinTAK5.7/README.md). For new desktop set-ups use [TAKX 5.8](TAKX5.8/README.md).

</details>

<br>

<details>
<summary><h3 style="display:inline">TAKX Plugin</h3></summary>

Available for **TAKX 5.8** (Windows). Sign in to ArcGIS, browse your layers or add one by URL,
and download them to the globe with each layer's own ArcGIS symbology (or a FeatureLink display
config), auto-refresh, PLI auto-send, and the same import/share formats as the other plugins.
QR codes can be shown but not scanned (no camera), and sharing is file based.

Install:

1. Get `FeatureLink-TAKX-Setup-<version>.zip`. It isn't on the Releases page yet, so build it with the
   command below. Extract it and run
   `FeatureLink-TAKX-Setup-<version>.exe` (admin rights). It finds your TAKX folder and replaces
   any older FeatureLink.
2. Restart TAKX, open **Plugins**, select **FeatureLink** and click **Start**.

Build it yourself with `cd TAKX5.8 && ./gradlew build takxInstallerZip` (JDK 17; NSIS for the
installer). See [`TAKX5.8/README.md`](TAKX5.8/README.md) for usage, building against your TAKX
install, and troubleshooting, and [`TAKX5.8/CHANGELOG.md`](TAKX5.8/CHANGELOG.md) for what's new.

</details>

## Related

- [CONFIG-FORMAT.md](CONFIG-FORMAT.md) - the display-config/QR payload contract between the Display Configurator and the ATAK/WinTAK/CloudTAK/TAKX plugins
- [AUTO-ICONSET-SPEC.md](AUTO-ICONSET-SPEC.md) - frozen cross-platform contract for turning an ArcGIS renderer into a matching ATAK iconset on every surface (canonical URL, UID formula, group/filename rules)
- [WebMapFeatureLayer-AutoConfigurator.md](WebMapFeatureLayer-AutoConfigurator.md) - the federated (server-free) auto-iconset rollout plan and per-platform status
- [ATAK-Plugin_FeatureLink](https://github.com/jpat-12/ATAK-Plugin_FeatureLink) - original standalone repo for the ATAK plugin, **deprecated**
- [infra-TAK](https://github.com/jpat-12/infra-TAK) - the console the `Infra-TAK/` module installs into
- [TAK-Portal](https://github.com/AdventureSeeker423/TAK-Portal) - the portal the `TAKPortal/` module installs into

## Support

If this project is useful to you, consider [buying me a coffee](https://buymeacoffee.com/jpat).
