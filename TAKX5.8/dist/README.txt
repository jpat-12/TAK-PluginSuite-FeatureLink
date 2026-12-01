FeatureLink for TAKX 5.8
========================

TAKX does not use WinTAK-style .wpk packages. A TAKX plugin is a single .jar that lives in
the "plugins" folder of your TAKX installation, and TAKX finds it at startup.

Install
  1. Unzip this folder anywhere.
  2. Double-click Install-FeatureLink.bat (it asks for admin rights, finds your TAKX folder
     under Program Files and copies the jar into its plugins folder). If TAKX is somewhere
     else, run:  Install-FeatureLink.bat "D:\path\to\TAKX"
     (Or copy plugin.featurelink-*.jar into <TAKX>\plugins yourself.)
  3. Restart TAKX, open the Plugins tab, click Plugins > Install, select FeatureLink, click
     Install, then Start. TAKX remembers it; use Config to auto-start it.

Update: run the installer again with the new zip (it replaces the old jar), restart TAKX.
Uninstall: uninstall FeatureLink in TAKX's Plugins panel, then delete the jar from
<TAKX>\plugins. Settings live in %USERPROFILE%\.takx\FeatureLink.

ArcGIS sign-in uses a browser redirect to http://localhost:51000/callback/ (ports 51000-51050);
those redirect URIs must be registered on the ArcGIS OAuth app.
