# FeatureLink for WebTAK

ArcGIS feature layers on WebTAK's map, in a browser. If your team has
[CloudTAK](../CloudTAK/README.md), its FeatureLink plugin is the more proven choice.

**Not yet run in a real WebTAK.** It is tested on a map made with OpenLayers and in the demo page below.

| Tab | What it does |
|---|---|
| **Layers** | Show, hide, fade, name, update (every 30 seconds to 1 hour) and share layers. Click a feature on the map to see it. Where the layer allows it, edit, move, add or delete features |
| **Add** | Find a layer by name or address. Open a FeatureLink config, a `.featurelinkshare` file or a data package with icons |
| **Send** | Copy items from TAK Server into an ArcGIS point layer. An item already there is updated |
| **Position** | Send your own position to a layer every 30 seconds, keep or delete what you sent, or make a new layer for it |
| **Settings** | Map scale, ArcGIS Enterprise, details for troubleshooting |

## Try it without WebTAK

Open `demo/standalone.html` in a browser, click **FeatureLink**, then **Find**. Everything in it is made up.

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

**For sign-in** (private layers and most editing), add your WebTAK address, such as
`https://tak.example.org:8443`, to `REGISTERED_ORIGINS` in
[`docs/featurelink-oauth-relay.html`](../docs/featurelink-oauth-relay.html) and publish that page. Until then
sign-in opens, but the result never reaches WebTAK. For ArcGIS Enterprise, your GIS administrator registers an
app with that page as its redirect address, and you enter its App ID under **Settings**.

## How it draws on the map

WebTAK does not publish calls for drawing on its map, and an earlier plugin that guessed blanked the whole
page. So FeatureLink adds nothing to WebTAK's map. It lays a see-through picture over it, and redraws that
whenever WebTAK reports a new centre or zoom.

- Layers are drawn above WebTAK's own markers. Use **How solid** to see through them.
- In 3D, layers are hidden and the panel says so. Turn the map north up as well: if WebTAK does not report
  that it is turned, layers are drawn in the wrong place.
- First check after installing: a feature you know should stay in place while you zoom. If it slides, change
  **Settings > Map scale**.

## What it cannot do

- Move WebTAK's map to a layer. The panel says how far away the nearest feature is instead.
- Read your own WebTAK marker. Position sharing uses the browser's position, or a place you click. A position
  vaguer than 1 km is not sent.
- Show icons from ATAK icon sets that did not come in a data package. Those features get the layer's own
  symbol or a coloured shape.
- Use a layer with an `http://` address. CloudTAK can, through its own server.
- Reshape lines and areas, or show more than 10,000 features of one layer.

## Sign-in and safety

- ArcGIS sign-in needs no TAK certificate. The token stays in memory and goes only to the portal you signed in
  to. Reloading the page signs you out. Signing out takes private features off the map.
- The list of layers, their styling and your callsign are kept in this browser. Features are not.
- Edits change only the columns you changed. Deleting asks twice.
- Text from a layer is always shown as text, and pictures only load from ArcGIS or the layer's own server.
- A file never changes where your position is sent without asking you.

## Develop

```bash
npm test          # Node 22.13 or later, nothing to install
node build.js     # rebuild dist/ and commit it
```

Rebuild after any change in `plugin/`, `../versions/webtak` or `../CloudTAK/plugin/lib/`: the ArcGIS code is shared with
the CloudTAK plugin. A test fails when `dist/` is out of date.
