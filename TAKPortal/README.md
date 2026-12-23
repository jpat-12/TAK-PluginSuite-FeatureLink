# FeatureLink in TAK Portal

Adds one page to [TAK Portal](https://github.com/AdventureSeeker423/TAK-Portal):
**Onboarding → FeatureLink**, where anyone signed in adds a layer config to their device.

Configs are made, changed and shared on the [FeatureLink config site](../ConfigSite/README.md), not
here. The page lists a person's own configs and the ones shared with them.

## Add a config to a device

| Button | What it does |
|---|---|
| **Open in ATAK** | Loads the config into the FeatureLink plugin on this Android device |
| **Open in TAKX** | Downloads the config. In TAKX: **FeatureLink → Layers → + Add Layer → Open file…** |
| **Open in WinTAK** | Downloads the config. The WinTAK plugin (5.6 or 5.7) sees it in Downloads and asks before adding it. WinTAK is in long-term support, so use TAKX 5.8 for new set-ups |
| **Open in CloudTAK** | Opens CloudTAK, which asks before adding the layer. Shown when the site has a CloudTAK address |
| **QR** | Shows a code for the plugin's QR import on another device |
| **Download** | Saves the config as a file, for one too big for a QR code |
| **Make or change configs** | Opens the FeatureLink site |

## Install

Install the config site first. Its installer also links this portal to it.

```bash
cd TAK-PluginSuite-FeatureLink
sudo bash ConfigSite/install.sh
sudo bash TAKPortal/install.sh      # finds ~/TAK-Portal, /opt/TAK-Portal or /root/TAK-Portal
                                    # or give the folder: install.sh /path/to/TAK-Portal
```

**Upgrading from 2.12.14 or older:** this takes out the **Administration → FeatureLink Configs** page
and the configurator. Install the config site first; it brings your saved configs over. Old links to
the configurator open the same config on the site.

Run the installer again after every TAK Portal update: the portal's updater checks out a clean copy,
which takes the page out. `bash uninstall.sh` removes it.

## How it works

The portal's server asks the site which configs the signed-in person can load, using a token that
never reaches the browser. The token is read-only and never has admin reach. The site's address and
the token are in `data/featurelink-configs/site.json` in the portal's data volume, written by
`ConfigSite/install.sh`.

If the portal's own sign-in is turned off (`PORTAL_AUTH_ENABLED=false`), anyone who can open the
portal can load the configs shared with everyone.

`patch-portal.js` makes every change to TAK Portal's own files, between `featurelink:begin` and
`featurelink:end` comments, so there is no fork to maintain.

## Supported TAK Portal versions

TAK Portal **1.3.22 and newer, including every 2.x release up to 2.1.12**. The installer checks
first (`node patch-portal.js --check <portal>`). If a release has moved something this module
attaches to, it says what is missing and leaves the portal unchanged.

```bash
bash test/upstream/check-upstream.sh            # newest release of each line, plus main
bash test/upstream/check-upstream.sh 2.1.12     # one release
```

CI runs the same check every Monday (`.github/workflows/portal-upstream.yml`).
