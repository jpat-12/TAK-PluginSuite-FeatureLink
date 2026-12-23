# FeatureLink in TAK Portal: admin guide

For the person who runs TAK Portal. How the module is built is in [`README.md`](README.md); the
config file format is in [`../CONFIG-FORMAT.md`](../CONFIG-FORMAT.md).

A **config** says how one ArcGIS layer looks in TAK: symbols, labels, popups and update frequency.
You make configs; field users pick them up.

| Page | Who it's for |
|---|---|
| **Administration → FeatureLink Configs** | You: create, share and delete configs |
| **Onboarding → FeatureLink** | Field users: download a config or open it in their app |

## Set up once

1. **Install:** on the TAK Portal server, run `bash install.sh` in this folder. It rebuilds the portal.
2. **Choose the admins:** in **Access Control**, give `page.featurelink_configs` to the role that
   should manage configs. Global admins already have it.
3. **Optional settings:** set these as environment variables on the TAK Portal container, then
   recreate it.

| Setting | What it does | If you leave it out |
|---|---|---|
| `FEATURELINK_CLOUDTAK_URL` | Your CloudTAK address (`https://` only). Shows **Open in CloudTAK** buttons. | No CloudTAK buttons |
| `FEATURELINK_DISPLAY_EDITORS=owners` | Lets any signed-in user create configs and edit their own | Only FeatureLink admins can save |
| `FEATURELINK_ARCGIS_ALLOWED_HOSTS` | ArcGIS hosts the portal may read icons from. Your list replaces the default, so include the Esri hosts too if you use both: `*.arcgis.com, *.arcgisonline.com, *.esri.com, gis.example.org` | Esri's cloud only |

## Publish a layer

1. Open **Administration → FeatureLink Configs** and select **+ Add Data Layer(s)**.
2. Choose **Web Map** for every layer in an ArcGIS map, or **FeatureLayer** for a single layer.
3. Work through the numbered steps: **CoT Mapping**, **Icon Sets**, **Render by Column**,
   **Update Frequency**. The preview changes as you go.
4. Select **Save Dataset**. It now shows under **Onboarding → FeatureLink**.
5. Open that page yourself and load the config on one device before you tell the team.

## Share it

| Button | Use it when | Sign-in needed on the device |
|---|---|---|
| **Config QR** | Someone is next to you with the FeatureLink plugin | No |
| **Download** (Onboarding page) | The config is too big for a QR code (over 2,900 bytes) | Yes |
| **Open in ATAK** (Onboarding page) | They're browsing the portal on their Android device | Yes |
| **Open in CloudTAK** | They use CloudTAK with the FeatureLink plugin | Yes, to CloudTAK and the portal |
| **Link QR** / **Copy link** | Another admin should open it in the configurator | Yes, to the portal |

> **A Config QR has no lock on it.** Anyone who photographs it has the config, including the
> layer's address. Protect sensitive layers with sharing settings in ArcGIS, not by hiding the QR.

## Look after it

- **Change a config:** select **Open**, edit, save, then ask users to load it again. A downloaded
  file or an old Config QR keeps the settings it was made with.
- **Icon sets:** in the configurator, **Icon Sets** lists each set and the configs that use it.
  Deleting one that's in use makes those markers fall back to a plain default on devices that don't
  already have it.
- **Back up:** everything is in `data/featurelink-configs/` in the `tak_portal_data` Docker volume.
  Include that volume in your backups. Deleting a config can't be undone.
- **Update:** pull this repository and run `bash install.sh` again. Do the same after updating TAK
  Portal itself.
- **Remove:** `bash uninstall.sh`. Your saved configs stay in the volume.

## If something's wrong

| What you see | Why, and what to do |
|---|---|
| "View only" badge, Save is greyed out | The user isn't a FeatureLink admin. Give their role `page.featurelink_configs`, or set `FEATURELINK_DISPLAY_EDITORS=owners`. |
| "… is not a permitted ArcGIS host" | Add that host to `FEATURELINK_ARCGIS_ALLOWED_HOSTS`. A server on a private address (such as `10.x` or `192.168.x`) is refused even when it's listed. |
| No **Open in CloudTAK** button | `FEATURELINK_CLOUDTAK_URL` isn't set, isn't `https://`, or the config came from an uploaded file rather than a layer address. |
| "No display styling exported yet" on the Onboarding page | The config was made from an uploaded file. Field users need one made from an ArcGIS layer address. |
| An old config that only admins can open | It was saved before configs had owners. An admin can open it and save a new copy. |
| `ERROR: could not find … anchor` during install | TAK Portal changed the code this module attaches to, so the part named in the message is missing. Run `bash uninstall.sh` and open an issue with the message. |
