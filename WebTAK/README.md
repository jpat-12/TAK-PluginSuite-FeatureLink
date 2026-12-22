# FeatureLink viewer for WebTAK (prototype)

See one ArcGIS layer in a panel inside WebTAK. Nothing you do here changes the layer.

**For daily use in a browser, use [CloudTAK](../CloudTAK/README.md).** Its FeatureLink plugin puts layers on the
map, applies display configs and sends positions. This viewer is for teams that only have WebTAK.

| It does | It does not |
|---|---|
| Open a public layer from its address, or a private one after ArcGIS sign-in | Draw on WebTAK's own map (see below) |
| Show the features on a small map in the panel, in the layer's colors | Show picture icons: those become blue dots |
| List each feature with its details (first 200 listed, first 5,000 drawn) | Edit, send positions, or refresh by itself |
| | Work with an ArcGIS Enterprise sign-in |

It has not been run in a real WebTAK yet, only in a stand-in page.

## Try it without WebTAK

Open `demo/standalone.html` in a browser and click **FeatureLink**. Private layers need WebTAK, because
sign-in only answers to registered addresses.

## Install

You need admin access to the TAK Server, and Python 3 on it. On the server:

```bash
git clone https://github.com/jpat-12/TAK-PluginSuite-FeatureLink.git
cd TAK-PluginSuite-FeatureLink/WebTAK
sudo ./install.sh
```

Reload WebTAK with Ctrl+Shift+R. **FeatureLink** is in the tools menu. TAK Server does not need a restart.

- If it says `webtak-manifest.json not found`, run TAK Server's `setup-for-extracted-war.sh` first. If
  WebTAK is in another folder, use `sudo WEBTAK_DIR=/that/folder ./install.sh`.
- Run `install.sh` again after every TAK Server upgrade: the upgrade replaces WebTAK's files.
- To take it out: `sudo ./install.sh --remove`. The list of plugins as it was before the last change is in
  `webtak-manifest.json.featurelink-backup`.

**For private layers**, add your WebTAK address (such as `https://tak.example.org:8443`) to
`REGISTERED_ORIGINS` in [`docs/featurelink-oauth-relay.html`](../docs/featurelink-oauth-relay.html) and
publish that page. Until then sign-in opens, but the result never reaches WebTAK.

## Sign-in and safety

- Signing in uses ArcGIS only. It needs no TAK certificate, so the browser's inability to present one from a
  plugin is not a problem here.
- The ArcGIS token is kept in memory, sent only to `arcgis.com` addresses over https, and never put in a web
  address. Reloading the page signs you out.
- Text from a layer is always shown as text, so a layer cannot run code in WebTAK.

## Drawing on WebTAK's map

WebTAK's map functions are not published, and an earlier plugin that guessed blanked the whole page. **Copy
WebTAK details** copies the names of the functions your WebTAK offers, without any data. That list is what is
needed to decide if drawing on the map is possible.

## Develop

```bash
npm test          # Node 22, nothing to install
node build.js     # rebuild dist/ after any change in plugin/ or VERSION, and commit it
```
