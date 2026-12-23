using System.Reflection;
using System.Resources;
using System.Runtime.InteropServices;
using System.Windows;

// C-36: AssemblyCompany was empty and the copyright had no holder, so the shipped binary was
// unattributable and failed any software-provenance/SBOM check. The licence is declared here as
// well as in MANIFEST.xml and the project README. WP5 owns the repo-level NOTICE and the
// third-party dependency inventory — Newtonsoft.Json 13.0.3 (MIT) is this assembly's only non-SDK
// dependency; see CROSS-PACKAGE REQUESTS in docs/remediation/wp3-wintak.md.
[assembly: AssemblyTitle("FeatureLink (WinTAK 5.7)")]
[assembly: AssemblyDescription("Sync ArcGIS Feature Layers and send Position Location Information (PLI) from WinTAK")]
[assembly: AssemblyCompany("Jonathan Pattara")]
[assembly: AssemblyProduct("FeatureLink for WinTAK 5.7")]
[assembly: AssemblyCopyright("Copyright © 2026 Jonathan Pattara. Licensed under the Apache License, Version 2.0.")]
[assembly: AssemblyTrademark("")]
[assembly: AssemblyMetadata("License", "Apache-2.0")]
[assembly: AssemblyMetadata("LicenseUrl", "https://www.apache.org/licenses/LICENSE-2.0")]
[assembly: NeutralResourcesLanguage("en-US")]
[assembly: ComVisible(false)]

// Version: the suite version (VERSION), as in MANIFEST.xml. The fourth field is the WinTAK SDK minor:
// 7 here, 0 in the 5.6 build, so file properties alone tell the two builds apart (C-17).
[assembly: AssemblyVersion("2.12.14.7")]
[assembly: AssemblyFileVersion("2.12.14.7")]
[assembly: AssemblyInformationalVersion("2.12.14+wintak5.7.0.144")]

// ── WinTAK plugin identity attributes ────────────────────────────────────────
// These are what WinTAK reads to validate and display the plugin.
// TakSdkVersion MUST match the installed WinTAK version or the plugin
// will be rejected as "Not a valid Plugin".
[assembly: WinTak.Framework.TakSdkVersion("5.7.0.144")]
[assembly: WinTak.Framework.PluginName("FeatureLink")]
[assembly: WinTak.Framework.PluginDescription("Browse, sync, and share ArcGIS Feature Layers on the map, and send this device's Position Location Information (PLI) to an ArcGIS Feature Layer. Ported from the ATAK FeatureLink plugin (com.atakmap.android.featurelink.plugin). Licensed under Apache-2.0.")]
