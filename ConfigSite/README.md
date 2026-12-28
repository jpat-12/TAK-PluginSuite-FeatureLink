# FeatureLink config site

A website at `featurelink.<your domain>` where people set up how ArcGIS layers look in TAK:
symbols, labels, popups, CoT mapping and refresh rate. Everyone signs in with their Authentik
account and keeps their own configs. Admins share configs with everyone or with chosen groups.

TAK Portal keeps one FeatureLink page, where people add a config to their device
([`../TAKPortal/`](../TAKPortal/README.md)). The same buttons are on this site.

```
Browser ──> Caddy ──> FeatureLink site ──> Authentik       signs people in
                            ▲
TAK Portal's server ────────┘  asks which configs a person can load (read-only, with a token)
```

## Who can do what

| | Their own configs | Configs shared with them | Everyone else's |
|---|---|---|---|
| **Anyone signed in** | Make, edit, delete, add to a device | Add to a device, make their own copy | Can't see them |
| **FeatureLink admin** | Everything | Everything | Everything, including sharing |

- An **admin** is a member of an Authentik group listed in `FEATURELINK_ADMIN_GROUPS`
  (`authentik Admins` unless you change it).
- Once a config is shared, only admins can change or delete it, even if someone else made it. An
  edit reaches everyone it is shared with.
- A config made from an uploaded file can't be shared or loaded on a device. Devices need a live
  ArcGIS layer address.

## Install

You need a server with Docker, Caddy and Authentik, as [infra-TAK](https://github.com/jpat-12/infra-TAK)
sets up, and a DNS record for `featurelink.<your domain>` that points to it.

```bash
git clone https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git
cd TAK-PluginSuite-FeatureLink
sudo bash ConfigSite/install.sh
sudo bash TAKPortal/install.sh      # if you use TAK Portal
```

The installer reads your domain from infra-TAK, registers the site in Authentik, publishes it in
Caddy, and links TAK Portal. Options are listed at the top of [`install.sh`](install.sh); the ones
you're most likely to need:

| Option | What it does |
|---|---|
| `--admin-groups "authentik Admins,GIS Team"` | Which Authentik groups are admins here |
| `--cloudtak-url https://map.example.org` | Shows **Open in CloudTAK** |
| `--domain`, `--authentik-host` | For a server without infra-TAK |

Every Authentik account can sign in. To limit that, bind a group to the FeatureLink application in
Authentik.

### Coming from the older TAK Portal module

The first run copies the configs and icon sets TAK Portal holds. They keep their owners and ids, so
old links still work. **Configs that devices could load arrive shared with everyone**, because every
TAK Portal user could load them before. Check the list after installing and narrow what shouldn't be.
The originals stay in TAK Portal's data volume.

## Everyday use

1. Choose **Add layer** and paste a layer's address, or open it from a Web Map.
2. Go through the five steps (Layer, Names, Symbols, Refresh, Send to TAK) in any order, then **Save**. It is
   private to you. The map beside the steps shows your markers as you choose names and symbols. Tap one
   to see its popup. **Rows** in the corner shows the layer's rows instead.
3. Choose **Add to device**: open it in ATAK, scan the QR code, or use a button for TAKX, WinTAK or
   CloudTAK.
4. Admins: choose **Share** to pick everyone or certain groups. Type group names exactly as they are
   in Authentik.

> **A config's QR code has no lock on it.** Anyone who photographs it has the config, including the
> layer's address. Protect sensitive layers with sharing settings in ArcGIS.

A device keeps the config it loaded. After you change one, people need to load it again.

## Settings

In `ConfigSite/.env`, which the installer writes. Run `sudo docker compose up -d` in this folder after
a change.

| Setting | What it does | If you leave it out |
|---|---|---|
| `FEATURELINK_ADMIN_GROUPS` | Authentik groups that are admins, separated by commas | `authentik Admins` |
| `FEATURELINK_DISPLAY_EDITORS=admins` | Only admins can make configs and icon sets | Everyone can |
| `FEATURELINK_CLOUDTAK_URL` | Your CloudTAK address (`https://` only) | No CloudTAK button |
| `FEATURELINK_ARCGIS_ALLOWED_HOSTS` | ArcGIS servers the site may read icons from. Replaces the default, so list Esri's too if you use both: `*.arcgis.com,*.arcgisonline.com,*.esri.com,gis.example.org` | Esri's cloud only |
| `FEATURELINK_SESSION_HOURS` | How long a sign-in lasts | 8 |
| `FEATURELINK_MAP_TILES` | The background map on the setup page: `off` for none, or your own map server, such as `https://tiles.example.org/topo/{z}/{x}/{y}.png` | USGS topographic map of the United States |

## Look after it

- **Update:** `git pull`, then run both installers again.
- **Update TAK Portal:** run `TAKPortal/install.sh` again afterwards.
- **Back up:** the Docker volume `featurelink_data` holds every config and icon set. Keep `.env` too;
  it holds the site's Authentik secret, so store it safely.
- **See who changed what:** `sudo docker compose logs featurelink-site | grep audit`
- **Remove:** `sudo bash uninstall.sh`. The configs stay in the volume.

## Good to know

- **The background map comes from outside.** Each person's browser asks the U.S. Geological Survey for it, which
  tells that server which area they look at ([`PRIVACY.md`](../PRIVACY.md) §2.4). `FEATURELINK_MAP_TILES=off` stops it.
  Without internet, or outside the United States, markers show on a plain ground and setup works the same.
- Your own map server needs the usual web map tiles (Web Mercator, 256 pixels) down to zoom level 16. Everyone who
  signs in can see its address, so don't put a secret key in it. The page shows no credit line for it: check
  what its license asks for.
- The map is a preview. Marker sizes are close, not exact, it shows points only, and it ignores zoom limits.
- Group changes in Authentik count from a person's next sign-in, at most 8 hours later.
- **Sign out** ends the FeatureLink sign-in and opens Authentik's sign-out page. On a shared computer,
  sign out of Authentik there too, or the next person is signed straight back in.
- Configs belong to a username. If someone's Authentik username changes, an admin still sees their
  configs, but they don't.
- Restarting the site signs everyone out. Nothing saved is lost.

## If something's wrong

| What you see | What to do |
|---|---|
| "Sign-in isn't available" | Authentik didn't answer. Check it's running; `docker compose logs featurelink-site` has the reason. |
| "Sign-in failed" for everyone | Run `sudo AUTHENTIK_API_TOKEN=... bash install.sh` to register the site again. Any Authentik API token for an admin works. |
| "… is not a permitted ArcGIS host" | Add the host to `FEATURELINK_ARCGIS_ALLOWED_HOSTS`. Servers on a private address (`10.x`, `192.168.x`) are always refused. |
| Someone should be an admin and isn't | Check their groups in Authentik against `FEATURELINK_ADMIN_GROUPS`, then have them sign out and in. |
| TAK Portal says FeatureLink isn't connected | Run `ConfigSite/install.sh` again. |

## For developers

```bash
npm ci && npm test && npm run lint
```

Plain Node and Express, no build step. `src/` is sign-in and the app, `routes/` and `services/` the
API, `assets/configurator/` the Display Configurator. `services/featurelinkAccess.service.js` holds
every permission rule. The config format is in [`../CONFIG-FORMAT.md`](../CONFIG-FORMAT.md) and icon
sets in [`../AUTO-ICONSET-SPEC.md`](../AUTO-ICONSET-SPEC.md).
