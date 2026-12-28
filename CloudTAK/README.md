# FeatureLink — CloudTAK Plugin

A CloudTAK (browser) plugin that bridges CloudTAK to ArcGIS Feature Services — the same
capability as the [ATAK5.6 FeatureLink plugin](../ATAK5.6/README.md), ported to CloudTAK's
Vue3/TypeScript plugin architecture. Sign in to an ArcGIS Portal, browse and download hosted
Feature Layers onto the map, stream a PLI-style position feed to a shared layer, and push
individual map items to a layer — all from inside CloudTAK.

---

## Why this isn't a 1:1 port

CloudTAK plugins are browser modules that run inside the CloudTAK web UI, not Android APKs —
several ATAK-specific mechanisms don't have a direct equivalent and were adapted:

| ATAK plugin | CloudTAK plugin |
|---|---|
| Device GPS → PLI layer (`MapView.getSelfMarker()`) | CloudTAK's own CoT self-marker position (best-effort; see **Known limitation** below) |
| Radial (long-press) menu → "Send to Feature Layer" | **Send Item to Feature Layer** picker in the plugin panel — pick an on-screen item, pick a layer, Send |
| Radial menu → send an edited feature back to its layer | **Send Edits to Feature Layer** in the plugin panel (Home tab). CloudTAK's PluginAPI has no radial/context-menu hook, so it lists this plugin's on-screen markers that were moved or renamed since download and writes each change to the row it came from (`applyEdits` update of that ObjectID). Point features only; send before the layer's next auto-refresh, which redraws markers from the server |
| QR code scan/generate (ZXing camera) | Dropped. Layer/PLI-endpoint sharing is download-`.featurelinkshare` / paste-JSON / upload-`.json` instead |
| ATAK Mission Package send-to-contact | The share button downloads a `<name>.featurelinkshare` file to hand off by any channel. An in-app send to a picked TAK contact (ATAK/WinTAK/CloudTAK) is fully designed against CloudTAK's `/api/marti/package` + contacts API but not yet built — see [`docs/CLOUDTAK-SHARE-DESIGN.md`](../docs/CLOUDTAK-SHARE-DESIGN.md) |
| ATAK Mission Package **received** by a CloudTAK session | Auto-ingested from CloudTAK's Import Manager — see **Receiving ATAK/WinTAK layer shares** below |
| `featurelink://import` deep link, native OAuth WebView | TAK Portal's **Open in CloudTAK** link: `<cloudtak>/#featurelink-import=<base64url config JSON>`. The plugin takes it out of the address bar at startup and, once the map is ready, asks the operator before adding the layer (`lib/portalHandoff.ts`). Only a display config with an https layer URL is accepted. Not yet verified: whether the fragment survives CloudTAK's sign-in redirect when the operator was signed out |
| OAuth PKCE sign-in, `featurelink://auth` custom-scheme redirect | Same OAuth2 PKCE flow and same ArcGIS OAuth app/client ID, redirecting to ArcGIS's hosted login page in a popup — but the redirect_uri is a fixed relay page instead of a custom URI scheme, so it works unmodified on every CloudTAK deployment (see **Authentication** below) |

## Per-layer auto-refresh

Each layer row has its own refresh interval in seconds (0 = off, otherwise 30 s – 24 h; the row
shows the accepted value and how often the layer refreshes). A config from TAK Portal or a share
sets the starting interval for a newly added layer from its `freq` (`{iv, u}` with u in s/min/hr,
converted to seconds and clamped); a layer already on the device keeps the operator's own value.
Auto-refresh starts after the layer's first manual download.

## Known limitation — PLI auto-send

CloudTAK's public `PluginAPI` doesn't (yet) expose a confirmed way to read the operator's own
CoT self-marker position — the same gap `CloudTAK-Plugin_StatusBoard_CAP` flags for its
`pullCotPosition()` hook. `lib/cot.ts`'s `getSelfPosition()` attempts a best-effort reach-in
and degrades to a silent no-op (logged once to the console) if that shape isn't what's
actually there on your CloudTAK build. Re-verify `getSelfPosition()` against your CloudTAK
version, or replace it with a confirmed API once CloudTAK exposes one.

## Receiving ATAK/WinTAK layer shares (auto-import)

When an ATAK/WinTAK user hits **Share** on a FeatureLink layer, ATAK only knows how to send an
ATAK Mission Package — there's no CloudTAK-aware send path. Sent to a CloudTAK session, that
package lands in CloudTAK's own generic **Import Manager**, which tries to build a map tileset
from it and fails ("No features found… Cannot create tileset") since it's a small JSON config,
not spatial data. The uploaded `.zip` survives that failure, and inside it is a
`<name>.featurelinkshare` file.

`lib/importIngest.ts` polls CloudTAK's `/api/import` every 60s for packages named like ATAK's
share convention (`FeatureLink - <layer>`), downloads the raw zip, extracts that file
(`lib/zipReader.ts` parses the ZIP by hand + `DecompressionStream`, no bundled zip dep), and
applies it the same way **Add Layer → Import Config** does. Success/failure surfaces as an
**Auto-Import** row on the Home tab.

**Data packages** (`FeatureLink-<name>-<stamp>`, see `docs/DATA-PACKAGE-FORMAT.md`) go through the
same poll. `lib/packageContents.ts` reads **every** layer config in the package (not just the
first) and every iconset, zipped or expanded; the iconsets are registered with CloudTAK — spritesheet
regenerated — *before* the layers are applied, once per import. An iconset the server
already has is never changed, only its spritesheet rebuilt, because a package can come from anyone on
the TAK network. CloudTAK's own importer already
turns the package's `cot/` features into saved features when WinTAK sends the CloudTAK-shaped
package; this plugin adds the layers and the working icons on top.

This reaches past `PluginAPI`'s documented surface to call `/api/import` directly with a token
read out of `localStorage` (`lib/cloudtakInternals.ts`), so it's inherently fragile against
future CloudTAK changes — every failure path is caught and shown rather than failing silently.
Note the match is done **client-side** on the import name; CloudTAK's `/api/import` `filter`
query param is a plain substring match, not a regex (an anchored `^FeatureLink` matches nothing).

## Authentication

Sign-in opens ArcGIS's own hosted OAuth2 login page (PKCE flow, ported from the ATAK plugin's
`ArcGISAuthManager`/`OAuthHelper`) in a popup — clicking **Sign in with ArcGIS** never navigates
CloudTAK itself away, and the panel resolves once the user has authenticated with ArcGIS
(including SSO/enterprise/social logins, unlike the old username/password approach). CloudTAK
never sees the password.

**Works out of the box on any CloudTAK deployment — no per-install ArcGIS setup needed.** The
tricky part of web OAuth is normally that ArcGIS only accepts a pre-registered, exact
`redirect_uri` per app (no wildcards), so a naive port would need every CloudTAK hostname
individually registered. Instead, the OAuth app's one and only registered `redirect_uri` is a
small static relay page — [`docs/featurelink-oauth-relay.html`](../docs/featurelink-oauth-relay.html)
in this repo, published via GitHub Pages — that the popup lands on after ArcGIS auth completes.
The relay forwards the result back to whichever CloudTAK origin actually opened the popup (via
`window.opener.postMessage`, targeted using the origin embedded in the OAuth `state` param), so
the plugin's own origin is never involved in ArcGIS's redirect_uri allowlist at all. See
`ARCGIS_OAUTH_CLIENT_ID` / `ARCGIS_OAUTH_RELAY_URL` in `plugin/lib/config.ts` — if you fork this
plugin under your own ArcGIS OAuth app, update both.

The OAuth exchange itself lives in `lib/oauth.ts`; the popup lifecycle, `postMessage` handshake,
and session/token persistence + silent refresh are in `lib/arcgisAuth.ts`'s `beginSignIn()`.

## Required server config — Content-Security-Policy

CloudTAK's nginx config sends a `Content-Security-Policy` header whose `connect-src` directive,
by default, only allows the browser to `fetch()` the CloudTAK server itself — which blocks
**every** ArcGIS REST call this plugin makes (OAuth token exchange, layer search/download, PLI
publish, all of it) with a generic `TypeError: Failed to fetch`. This isn't a plugin bug or
something `install.sh` can fix — it's CloudTAK's own server-side CSP header, controlled by an
env var CloudTAK already supports (`api/nginx.conf.js`). Set it on the `api` service in a compose
file next to CloudTAK's `docker-compose.yml`:

| CloudTAK installed by | Put it in |
|---|---|
| infra-TAK | `docker-compose.custom.yml` (infra-TAK creates it, loads it last and never overwrites it; replace its `services: {}` line) |
| anything else | `docker-compose.override.yml` (Docker Compose loads it on its own) |

```yaml
services:
  api:
    environment:
      NGINX_CSP_CONNECT_SRC: "https://www.arcgis.com,https://*.arcgis.com,https://api.github.com"
```

- `https://api.github.com` is only for the message that a newer FeatureLink is out. Leave it out and
  that message never shows.
- Setting it in CloudTAK's `.env` alone does nothing: CloudTAK's `docker-compose.yml` doesn't pass
  it to the container.
- Separate hosts with commas, not spaces, and leave out `'self'` (CloudTAK adds it). A value with
  spaces stops the API's web server config from being written.

Then recreate the container so nginx regenerates its config (a plain `restart` won't pick up a
changed env var):

```sh
docker compose up -d api
```

Verify it took effect:

```sh
curl -sI https://<your-cloudtak-host>/ | grep -i content-security-policy
# should include: connect-src ... https://www.arcgis.com https://*.arcgis.com
```

If you're pointing this at an ArcGIS **Enterprise** portal instead of ArcGIS Online, add that
portal's own domain to the same comma-separated list too.

### Layers on a plain `http://` server

A browser won't load an `http://` address from an `https://` page, so FeatureLink sends those requests
through CloudTAK's own Plugin Proxy (CloudTAK 14). Until an admin sets it up, adding the layer shows a
message that names the address to allow:

1. In CloudTAK, open **Admin > Config** and find **Plugin Proxy**.
2. Turn it on and add the server under **Allowed Origins**, for example `http://gis.example.com:6080`.

Nothing on an `http://` layer is encrypted between CloudTAK and that server. FeatureLink never sends your
ArcGIS sign-in there, so only public layers work, and it refuses to send position reports to one.

## UI parity with the ATAK version

Outside of the platform-forced adaptations in the table above, this plugin intentionally
mirrors the ATAK version's layout rather than redesigning it: the same Home / Layers / PLI
tabs, the same section groupings and titles ("Feature Statistics", "My ArcGIS Layers",
"Public Layers", "PLI Feature Layer"), the same collapsible-section behavior — including the
PLI Feature Layer section auto-collapsing the first time it's found connected, ported from
`FeatureLinkDropDownReceiver.maybeAutoCollapsePliLayerSection` — and the same green/red/gray
status-color conventions for connected/disconnected/off. If you're extending this plugin,
keep new UI in that spirit rather than introducing a different pattern.

---

## Requirements

- CloudTAK 13.x or 14.x. Checked against 14.19.2's published types and folder layout; not yet run
  on a live CloudTAK 14 server.
- A CloudTAK checkout (for `install.sh`) or `@tak-ps/cloudtak` types (for dev typecheck).
- `NGINX_CSP_CONNECT_SRC` set on CloudTAK's `api` service to allow ArcGIS domains (see
  **Required server config** above) — without it, every ArcGIS REST call fails with
  `Failed to fetch`.

## Develop

The plugin compiles **inside** CloudTAK, which supplies the real `@tak-ps/cloudtak` types.
To typecheck in isolation:

```sh
cd plugin
npm install
npm run check   # vue-tsc --noEmit
```

> A `@tak-ps/cloudtak` "Cannot find module" error is expected in isolation — that dependency
> only resolves at build time inside CloudTAK.

## Install

```sh
./install.sh                 # install into ~/CloudTAK
./install.sh --pull          # git pull, reinstall + rebuild
./install.sh --remove        # uninstall
```

Pass the folder if CloudTAK isn't in `~/CloudTAK`: `./install.sh /path/to/CloudTAK`. The script
detects the CloudTAK version and puts the plugin where that version loads it from:

| CloudTAK | Plugin | Loader file |
|---|---|---|
| 14.x, and 13.102 or later | `app/plugins-local/featurelink/` | `app/plugins/featurelink.ts` |
| older 13.x | `api/web/plugins/featurelink/` | not needed |

CloudTAK 14 leaves folders under `app/plugins/` out of its Docker image, so a plugin copied there
never loads and nothing reports an error. Re-running `install.sh` moves an older install.

After install: **CloudTAK → Settings → Refresh App** (a hard refresh won't work — the service
worker intercepts requests). Appears in the right-side menu as **FeatureLink**.

Before first use, set `NGINX_CSP_CONNECT_SRC` per **Required server config** above — otherwise
sign-in and every ArcGIS REST call will fail with `Failed to fetch`.

### On an infra-TAK server

infra-TAK keeps CloudTAK in `~/CloudTAK` of the user that runs the console. As that user:

1. Get the plugin (only the `CloudTAK/` folder is downloaded):

   ```sh
   git clone --no-checkout --depth 1 --filter=blob:none \
     https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git
   cd TAK-PluginSuite-FeatureLink
   git sparse-checkout set CloudTAK
   git checkout
   ```

2. Add the ArcGIS hosts to `~/CloudTAK/docker-compose.custom.yml`, as in **Required server
   config** above. Do this first: the install recreates the container, which picks it up.
3. Install: `cd CloudTAK && ./install.sh`. The rebuild takes 5 to 15 minutes. Don't start a
   CloudTAK update or plugin install in the infra-TAK console meanwhile.
4. In CloudTAK: **Settings → Refresh App**, then open **FeatureLink** in the right-side menu.

infra-TAK's **CloudTAK → Update** keeps files it didn't put there, so the plugin should survive an
update. That comes from reading infra-TAK's code, not from a test: if FeatureLink is missing from
the menu afterwards, run `./install.sh` again. FeatureLink isn't in infra-TAK's own plugin list,
so update it with `./install.sh --pull`.

## Architecture

```
plugin/
  index.ts                     class-based entry — install/enable/disable, registers routes
  components/
    FeatureLinkMain.vue         shell: header (title, account button), Home/Layers/PLI tabs
    PluginIcon.vue               menu icon
    AccountView.vue             pushed view: sign in with ArcGIS (OAuth redirect) / sign out
    AddLayerView.vue            pushed view: add public layer by URL, paste/upload config JSON
    SendToLayerPicker.vue       pushed view: pick a map item + layer, send (radial-menu replacement)
    SendEditsView.vue           pushed view: send moved/renamed FeatureLink markers back to their rows
    LayerRow.vue                shared layer-list row (visibility, interval, actions)
    tabs/
      HomeTab.vue                 feature-count stats, quick-glance status card, Auto-Import status row
      LayersTab.vue                private (signed-in) + public layer lists
      PliTab.vue                   create/join PLI layer, auto-send toggle, share endpoint
  lib/
    types.ts                    ArcGISLayer, DisplayConfig, PLI payload types (ported schema)
    config.ts                   deployment constants (default portal URL, ArcGIS OAuth client ID)
    plugin-api.ts                holds the PluginAPI reference
    store.ts                     reactive state + localStorage persistence
    oauth.ts                     ArcGIS OAuth2 PKCE flow: auth URL, code exchange, refresh
    arcgisAuth.ts                session manager: sign in/out via OAuth popup, token persistence + refresh
    arcgisRest.ts                fetch-based ArcGIS REST client (search, download, applyEdits, publish, count-only query)
    displayConfig.ts             styling-rule JSON parse + per-feature color/icon/label resolution
    layerActions.ts              shared layer CRUD/download; feature counts on sign-in (count-only, no download)
    layerShare.ts                share-config JSON builder + clipboard/file-download helpers
    importConfig.ts              paste/upload/auto-ingested config JSON → apply (QR-scan replacement)
    importIngest.ts              polls /api/import for FeatureLink shares and data packages, applies them (see Receiving section)
    packageContents.ts           reads a received package's layer configs + iconsets (standard and CloudTAK shapes)
    zipReader.ts                 hand-rolled ZIP central-directory parse + DecompressionStream (no zip dep)
    cloudtakInternals.ts         reach-in: reads CloudTAK's session token from localStorage for /api/import
    cot.ts                       map marker reach-in, PLI breadcrumbs, on-screen marker listing
    scheduler.ts                 layer auto-refresh (each layer's own interval) + PLI auto-send loops
    featureOrigins.ts            per-marker record of the row it was downloaded from (for send-edits-back)
    featureEdits.ts              detects edited markers, builds and sends the applyEdits update
    portalHandoff.ts             TAK Portal "Open in CloudTAK" link: capture, validate, confirm, apply
```

## QR Code Schemas — dropped

The ATAK plugin's four QR code types (`credentials`, `pli_endpoint`, `layer_config`,
`pli_config`) are not carried forward as QR codes. `layer_config` and `pli_endpoint` survive
as plain JSON, importable via **Add Layer → Import Config** (paste or upload `.json`).
`credentials`/`pli_config` (which carried a plaintext ArcGIS password inside a scannable QR
code) are dropped entirely — sign-in now happens once, directly in the Account view, rather
than being something worth encoding into a shareable payload.

## License

Licensed under the Apache License, Version 2.0. See the [LICENSE](../LICENSE) file for details.
