# FeatureLink for WinTAK 5.7

Shows ArcGIS feature layers on the WinTAK map, shares them with other people, and sends your position to an
ArcGIS layer.

> **Setting up a new computer? Use TAKX 5.8 instead.** WinTAK is in long-term support: FeatureLink still
> gets fixes there, but TAKX is the desktop app to start with. See [`TAKX5.8/`](../TAKX5.8/README.md).
> Already on WinTAK 5.7? This plugin is for you.

**Status:** built from the same code as the WinTAK 5.6 plugin, with the same features. It has not been
loaded in a real WinTAK 5.7 yet, and there is no download yet.

## Which package do I need?

WinTAK only loads a plugin made for its own version. Look at the end of the file name:

| Your WinTAK | Package |
|---|---|
| 5.6 | `FeatureLink-<version>-5.6.0.151.wpk`, from [`WinTAK5.6/`](../WinTAK5.6/README.md) |
| 5.7 | `FeatureLink-<version>-5.7.0.144.wpk`, from this folder |

To install it, import the `.wpk` in WinTAK's Plugin Manager and restart WinTAK.

What the plugin does, its limits and the ArcGIS sign-in set-up are the same as for 5.6: see the
[WinTAK 5.6 README](../WinTAK5.6/README.md).

## Build it

You need Visual Studio 2022, .NET Framework 4.8, Python 3 and an installed WinTAK 5.7.

1. Get the whole repository, not only this folder. The code is in `WinTAK5.6/`.
2. Make a folder `WinTAK5.7\libs\` and copy these files into it from your WinTAK 5.7 folder. Git ignores
   them; never commit them.

   ```
   TAK.Engine.dll
   WinTak.Framework.dll
   WinTak.Common.dll
   WinTak.CursorOnTarget.dll
   WinTak.Net.dll
   WinTak.Graphics.dll
   WinTak.Display.dll
   WinTak.MissionPackages.dll
   Prism.dll
   Prism.Mef.Wpf.dll
   Prism.Wpf.dll
   ```

3. In this folder, run `nuget restore FeatureLink.sln`.
4. Build `FeatureLink.sln` as **Release, x64**. The package is
   `bin\Release\FeatureLink-<version>-5.7.0.144.wpk`. The build stops if a file is missing from it.

A **Debug** build also copies the plugin to `D:\Apps57\Plugins\`. For another folder, set
`FEATURELINK57_PLUGIN_DIR`.

## Change it

Change the code in `WinTAK5.6/`; this plugin picks it up. Only these files belong here:

| File | Why it differs from 5.6 |
|---|---|
| `FeatureLink.csproj`, `FeatureLink.sln` | Points at the 5.6 code and at the 5.7 DLLs |
| `Properties/AssemblyInfo.cs`, `MANIFEST.xml` | WinTAK version, and an id of its own |

It has its own version and its own release, tagged `wintak5.7-v<version>` ([`VERSIONING.md`](../VERSIONING.md) section 4). Test it
first with [`docs/testing/wintak.md`](../docs/testing/wintak.md).

## License

Copyright 2026 Jonathan Pattara. Licensed under the [Apache License, Version 2.0](../LICENSE).
