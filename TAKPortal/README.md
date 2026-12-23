# TAK Portal Module — FeatureLink Configs

Adds a **FeatureLink** entry under **Onboarding** and a **FeatureLink Configs**
entry under **Administration** to an existing
[TAK Portal](https://github.com/AdventureSeeker423/TAK-Portal) install (as
deployed by [infra-TAK](https://github.com/jpat-12/infra-TAK), default
`~/TAK-Portal`, Docker Compose).

Running the portal? Start with the [admin guide](ADMIN-GUIDE.md).

**Administration → FeatureLink Configs** is the full FeatureLink Display
Configurator — the same tool infra-TAK runs at `Infra-TAK/`
(`featurelink_displayconfig_assets/index.html`), ported into TAK Portal as its
own copy rather than a smaller hand-built form. Upload a dataset or point at a
live ArcGIS FeatureLayer URL, then set up symbology, labels, popups, CoT field
mapping, and layer properties with a live preview, and Save. See
[`../CONFIG-FORMAT.md`](../CONFIG-FORMAT.md) for the exact JSON/QR payload
contract this tool and the ATAK/WinTAK plugin share.

**Onboarding → FeatureLink** is where field users go: anyone already logged
into TAK Portal can browse the saved configs and download or **Open in ATAK**
— no separate login or token for the plugin. The user downloads the config
through their own already-Authentik-gated browser session (same as clicking
any other download link in the portal), then the plugin either opens it via
the `featurelink://import` deep link or the user imports the downloaded file
manually, same as any other exported FeatureLink display config.

**Anyone logged in can open the Display Configurator** to preview a layer, but
**only FeatureLink admins can change layer display** by default: saving or deleting a
dataset config, and uploading, generating or deleting an icon set, need
`page.featurelink_configs`. Everyone else sees a "View only" badge and a disabled Save
button, and the server refuses the change with 403 (`featurelinkAccess.service.js`'s
`requireDisplayEditor()`). To go back to the earlier model, where any logged-in user may
create configs and edit or delete the ones they created, set
`FEATURELINK_DISPLAY_EDITORS=owners` in the TAK Portal container's environment. Under
either policy, editing or deleting an existing config is still restricted to whoever
created it (`created_by`, stamped server-side) or an admin. The Administration hub page
(`/featurelink-configs` itself, the list view) still requires `page.featurelink_configs`.

## Sharing a config: QR, Open in TAKX, CloudTAK or WinTAK

- **Config QR** (hub rows and the Onboarding cards): a QR code carrying the config itself, the
  same plugin-ready JSON as Download and the configurator's "URL + Config" QR mode, for the
  FeatureLink plugin's QR import. Configs over 2,900 bytes are too large for one code; the page
  says so and points at Download. **Link QR** is the older QR of a link into the configurator,
  which needs a portal sign-in on the scanning device.
- **Open in CloudTAK** (hub rows, Onboarding cards, and the configurator's QR panel): opens
  CloudTAK at `<cloudtak>/#featurelink-import=<base64url config JSON>`. The FeatureLink CloudTAK
  plugin asks the operator before it adds the layer. The config rides in the URL fragment, so it
  never reaches a server log. The button only appears once the portal knows where CloudTAK is:
  set `FEATURELINK_CLOUDTAK_URL=https://<your-cloudtak-host>` in the TAK Portal container's
  environment, or write `{"cloudtakUrl": "https://<your-cloudtak-host>"}` to
  `data/featurelink-configs/client-links.json` (inside the `tak_portal_data` volume, so no
  compose edit is needed). Only `https://` addresses are accepted.
- **Open in TAKX** (same three places) is the recommended desktop hand-off. A web page can't open
  TAKX itself, so the button downloads the config as a `.featurelinkshare` file and shows the next
  step: in TAKX, **FeatureLink → Layers → + Add Layer → Open file…** and pick the file.
- **Open in WinTAK (legacy)** downloads the same file. The WinTAK 5.6 plugin watches the Downloads
  folder and asks before it adds the layer; WinTAK 5.7 has no receiver. WinTAK is end of life, so
  use TAKX where you can.

  Both use `GET /api/featurelink/configs/:id/download?as=featurelinkshare`, the same JSON and the
  same sign-in as Download under a different file name. On a computer running both clients, either
  button also triggers WinTAK's prompt, because the file is the same.

## Why a module instead of a fork

TAK Portal is deployed by cloning straight from upstream
(`AdventureSeeker423/TAK-Portal`) and rebuilt in place with
`docker compose up -d --build` / `./takportal update`. A fork would need a
manual merge against upstream on every update; this module instead patches a
stock checkout idempotently (same convention as
[`InfraTAK-Module-MigrateAuthentik`](https://github.com/jpat-12/InfraTAK-Module-MigrateAuthentik))
so a plain `git pull` from upstream + re-running `install.sh` keeps both the
module and upstream's own updates intact.

## Why there's no plugin-side token

TAK Portal sits entirely behind an Authentik `forward_single` proxy provider
on `takportal.<fqdn>` (same pattern as Node-RED) — Caddy calls out to
Authentik's outpost and only forwards a request once it carries a valid
session cookie. That's a browser mechanism: a non-interactive HTTP client
(the plugin polling an API on its own) has no cookie jar and can't complete
Authentik's login/MFA redirect, so it would never even reach TAK Portal's
Node app, regardless of any auth scheme built into the app itself. Rather
than carve a hole in that Authentik gate for a machine client, this module
sidesteps the problem: the **person** downloads the config through their
own browser session (which already works fine — that's what forward_auth is
for), and the plugin only ever deals with a file the user handed it, not a
network call it has to authenticate on its own.

## What it adds

- **`assets/featurelink-configurator/`** — the ported Display Configurator:
  `index.html` (framework-free, same as infra-TAK's copy) + the bundled
  iconsets. Only three hardcoded URL references were changed (`ICONS_BASE`,
  the QR/copy-link builder, and the "Saved Configs" back-link) to match where
  this module mounts it — no other logic touched.
- **`services/featurelinkDatasets.service.js`** — dataset persistence, ported
  1:1 from `Infra-TAK/featurelink_displayconfig.py` (same record shape,
  same `datasets/<id>/record.json` + `data.bin` storage layout — under
  `data/featurelink-configs/`, inside the `tak_portal_data` volume so it
  survives rebuilds). Adds one field beyond the original: `exported_config`,
  the Mode 3 plugin-ready JSON the configurator's "Export Config JSON" button
  already builds client-side — saving now sends that alongside the internal
  state, so TAK Portal never has to re-derive Esri-renderer-to-plugin-schema
  logic on the server side.
- **`routes/featurelinkDatasetsAdmin.routes.js`** — CRUD backing the
  configurator (list/save/load/delete/raw-file), mirroring
  `featurelink_displayconfig.py`'s Flask routes 1:1. Mounted open-access at
  `/api/featurelink/admin/datasets` (any logged-in user) — ownership is
  enforced per-record inside the route handlers instead (see `canModify()`),
  not by a permission gate on the mount.
- **`routes/featurelinkConfigurator.routes.js`** — serves the ported
  `index.html` + iconsets at `/featurelink-configs/configurator`, also
  open-access.
- **`routes/featurelinkCustomIcons.routes.js`** /
  **`services/featurelinkCustomIcons.service.js`** — lets any logged-in user
  upload their own icon images into the configurator's icon picker, stored
  under `data/featurelink-configs/custom-icons/`. Mounted open-access at
  `/api/featurelink/admin/custom-icons`; deleting a set is restricted to its
  uploader or a `page.featurelink_configs` admin, same ownership pattern as
  datasets. See [`../CONFIG-FORMAT.md`](../CONFIG-FORMAT.md)'s "Custom icon
  sets" section for background on how ATAK resolves an iconset UID.
- **Icon Sets manager** — the configurator's **🎨 Icon Sets** header button lists
  every stored set with its icon count, resolved uid, where it came from
  (auto-generated from an ArcGIS renderer vs. uploaded), and which saved configs
  reference it. An open configurator re-reads the icon-set list when its tab becomes visible
  and every 30 s, and reloads changed sets' images (each set carries a `revision` the server
  bumps on every upload or regenerate), so a set changed elsewhere shows up without a page
  reload. Two supporting endpoints:
  - **`GET …/custom-icons/usage`** — sets plus their referencing datasets. Usage is
    matched on both iconset *name* (the configurator's internal state) and *uid* (the
    resolved `{uid}/{group}/{file}` usericonPath in `exported_config`), because an
    auto-generated set referenced from a Web Map override appears only by uid.
  - **`GET …/custom-icons/:name/download`** — repackages a stored set as an
    ATAK-installable iconset zip ([`../AUTO-ICONSET-SPEC.md`](../AUTO-ICONSET-SPEC.md)
    §7 layout) for direct install via ATAK's Settings ‣ Import Content. Written with a
    small store-only zip writer (`fs`/`crypto` only — no new host dependency, same
    constraint as the rest of this module); verified against Java's own
    `ZipFile`/`ZipInputStream`, which is what ATAK's importer uses.

  Deleting a set that saved configs still reference returns **409** with the
  referencing dataset list unless `?force=1` is passed — the UI re-confirms naming
  them, but the server check is the real guard, since deleting an in-use set makes
  those configs fall back to plain default markers on any device that hasn't already
  installed the iconset.
- **`services/featurelinkArcgisIconset.service.js`** + two endpoints on the
  custom-icons router (**`POST /api/featurelink/admin/custom-icons/from-arcgis`**,
  **`GET …/by-uid/:uid`**) — the TAK Portal half of the cross-platform
  auto-iconset feature. `from-arcgis` reads a FeatureServer layer's renderer,
  pulls every picture-marker (`esriPMS`) symbol's embedded image, and registers
  them as an icon set whose UID/group/filenames are computed *deterministically*
  per [`../AUTO-ICONSET-SPEC.md`](../AUTO-ICONSET-SPEC.md) — string-identical to
  what the ATAK plugin independently produces for the same layer, so a marker
  shared between them resolves to the same icon with **no shared server**.
  `by-uid` is an optional lookup so a device that meets an unfamiliar iconset UID
  can resolve it. This closes the "ATAK can't render an arbitrary custom marker"
  gap for renderer-embedded icons. Registration reuses the custom-icons manifest
  (`registerArcgisSet`), so no zip round-trip and no new host dependency (uses
  `fs`/`crypto` + Node 18+ `fetch`). *New; not yet field-tested.*
- **`routes/featurelinkBrowse.routes.js`** — the field-user list/download API
  behind the Onboarding page, mounted at `/api/featurelink/configs*`. Requires
  nothing beyond an ordinary logged-in session — by the time these handlers
  run, `portalAuth.middleware.js` has already verified the request and set
  `req.authentikUser`. Serves each dataset's `exported_config` verbatim.
- **`views/featurelink-configs.ejs`** — the Administration hub (list saved
  dataset configs, Open/Open in TAKX/Link QR/Config QR/Open in CloudTAK/Open in WinTAK
  (legacy)/Copy-link/Delete, "+ Add Data
  Layer(s)"). That button opens the configurator's Add Data source picker: Web Map (resolves
  every FeatureLayer it contains — one becomes a normal single-dataset session; several are
  listed with a checkbox each so you pick which ones to bring over, then "keep together"
  (tagged with a shared `group`, still independent datasets) vs. "display separately") or a single
  FeatureLayer, with or without setting up its symbology up front.
- **`views/featurelink.ejs`** — the Onboarding page (list configs; Download, QR,
  Open in ATAK, Open in TAKX, Open in WinTAK (legacy) and, when configured, Open in CloudTAK
  for any dataset with a live
  FeatureLayer configured).
- Patches (idempotent) to:
  - **`services/permissions.registry.js`** — `page.featurelink_configs`
    permission for the Administration hub page, plus carve-outs so
    `/featurelink`, the configurator, and the dataset/custom-icons APIs
    require no specific permission (open to any logged-in user).
  - **`services/portalAuth.middleware.js`** — adds `/featurelink`, the
    configurator, and the dataset/custom-icons APIs to
    `isAllowedNonAdminPath`, the same list `/setup-my-device` and `/plugins`
    are already on, so any logged-in user reaches them even if they're not in
    an admin/agency-admin/bridge-member group.
  - **`server.js`** — mounts the route files (including custom-icons), adds
    the two page routes.
  - **`views/partials/sidebar.ejs`** — the two nav links.

CoT field mapping (in the configurator's **CoT Mapping** tab) supports
multiple candidate columns per part — UID, CoT type, callsign, and remarks
each accept a checked list tried in order, first non-blank value wins. See
[`../CONFIG-FORMAT.md`](../CONFIG-FORMAT.md)'s "CoT field mapping" section.

## Install

```bash
git clone https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git
cd TAK-PluginSuite-FeatureLink/TAKPortal
bash install.sh                    # auto-detects ~/TAK-Portal, /opt/TAK-Portal, /root/TAK-Portal
# or: bash install.sh /path/to/TAK-Portal
```

This copies the module's files in (including the configurator's ~7,500
iconset files, so first install/update takes a little longer than a typical
`git pull`), patches `server.js` / `permissions.registry.js` /
`portalAuth.middleware.js` / `sidebar.ejs`, and runs
`docker compose up -d --build` to bake the changes into a rebuilt image.

Give **`page.featurelink_configs`** to whichever admin role should manage the
catalog, from TAK Portal's **Access Control** page (global admins have every
permission by default).

## Updating

Re-run `bash install.sh` — it's idempotent (each patch checks for its own
marker before applying) and safe to run repeatedly, including after `git
pull`ing a newer TAK Portal `main` from upstream. If the module's own repo
has a git remote, `install.sh` pulls it first automatically. If you're
updating from the pre-configurator-port version of this module, `install.sh`
migrates the old mount away automatically — verified with a round-trip test
(old state → migrated → uninstalled) that reproduces upstream byte-for-byte.

## Uninstall

```bash
bash uninstall.sh                  # or: bash uninstall.sh /path/to/TAK-Portal
```

Reverses the patches, deletes the copied files (including the configurator
assets), and rebuilds. Leaves `data/featurelink-configs/` in place — delete
it by hand if you also want the saved dataset configs gone.

## Known assumption / drift risk

The patches in `install.sh` anchor on exact strings from TAK Portal's
`server.js`, `permissions.registry.js`, `portalAuth.middleware.js`, and
`views/partials/sidebar.ejs` as of the version this module was written
against (verified against the live upstream source, including a round-trip
install/uninstall check that reproduces the original files byte-for-byte). If
upstream restructures those files significantly, a patch step will print an
`ERROR: could not find ... anchor` and exit rather than silently corrupt the
file — re-check the anchor against the new upstream source if that happens.

The ported `index.html` itself is a snapshot of infra-TAK's configurator as
of when this module was built — it does not auto-update if infra-TAK's own
tool gains new features later. Re-copy
`Infra-TAK/featurelink_displayconfig_assets/` and reapply the same three URL
edits (see the comments in `assets/featurelink-configurator/index.html`) to
pull in upstream improvements.
