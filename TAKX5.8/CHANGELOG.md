# FeatureLink for TAKX — changelog

Versions follow the suite `VERSION` file (see [`../VERSIONING.md`](../VERSIONING.md)).

## 2.12.14

- The ArcGIS token is only sent to the signed-in portal (or arcgis.com hosts for an ArcGIS
  Online session). A layer or PLI URL on any other host gets the token only after you approve
  that host by name; approvals are cleared on sign-out.
- Sign-in now sends and checks an OAuth `state` value; a redirect without it is refused.
- A pasted config can no longer change the portal while you are signed in.
- REST responses are capped in size.

## 2.12.13 — first release

First FeatureLink release for **TAKX 5.8**, confirmed working in TAKX 5.8 on Windows.

- ArcGIS sign-in (OAuth2 PKCE, system browser + loopback redirect), My ArcGIS layers, add
  layer by URL, download to the globe with auto-refresh, hide/show and remove.
- Markers are imported as CoT through TAKX's own CoT importer, so they behave like markers
  received from the network.
- Each layer's ArcGIS symbology (picture markers and simple markers, by unique value or class
  breaks, item-level styling first) is shown on its markers. FeatureLink display configs
  (`sym`/`lbl`/`popup`/`cm`) still apply and their shapes/colors take priority.
- PLI auto-send from the TAKX self marker, create a PLI layer, send the selected globe item to
  a layer.
- Import and share with the rest of the suite: URLs, TAK Portal links, QR payloads (shown, not
  scanned), Mode 1/2/3 configs, `.featurelinkshare` files.
- Windows installer (`FeatureLink-TAKX-Setup-<version>.exe`, also zipped) that finds the TAKX
  folder, replaces older FeatureLink jars and registers an uninstaller; plus a zip with the jar
  and `Install-FeatureLink.bat`.
- The status line reports how many features are on the map and the first error TAKX gave.

Fixed during TAKX testing: `NoSuchMethodError` on Start (`IUISpaceManager.addComponent`
return type); TAKX refusing to create markers through `getOrCreateMapObject`; markers ignoring
the layer's ArcGIS styling. `tools/check_takx_api.py` now checks every TAKX method the jar calls
against the 5.8.0 javadoc.

Known gaps: no QR scanning (no camera), no radial-menu hook, no contact send (sharing is
file based), ATAK iconsets aren't used, vector-only CIM symbols keep the CoT symbol.
