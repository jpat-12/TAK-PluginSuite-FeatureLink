# Vendored browser libraries (C-38)

These two libraries used to be loaded from public CDNs with **no Subresource Integrity and no
`crossorigin` attribute**, inside authenticated admin pages:

| Was | Used by |
|---|---|
| `https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js` | configurator `index.html` (Excel import) |
| `https://cdn.jsdelivr.net/npm/qrcode@1.4.4/build/qrcode.min.js` | configurator `index.html`, `views/featurelink-configs.ejs`, Infra-TAK hub |

Two separate defects:

1. **Supply chain.** A CDN compromise or DNS hijack executes attacker JavaScript inside an
   authenticated TAK Portal admin session, with no integrity check to stop it.
2. **Functional.** FeatureLink is explicitly targeted at DDIL (Denied, Degraded, Intermittent and
   Limited bandwidth) environments and at air-gapped TAK deployments. On any such network the
   Excel import and **every QR code** simply stop working, with no fallback and no error message —
   `QRCode is not defined` is thrown from `featurelink-configs.ejs`.

Both are now served from the portal's own origin. There is no remote `script-src` left on either
page, so a CSP restricted to `'self'` is achievable (tracked separately — the pages still carry
inline handlers in places).

Leaflet was added in 2.12.17 for the map on the setup page. It never came from a CDN.

## Provenance

| File | Upstream | Version | SHA-256 |
|---|---|---|---|
| `leaflet-1.9.4.min.js` | `dist/leaflet.js` in https://registry.npmjs.org/leaflet/-/leaflet-1.9.4.tgz | 1.9.4 | `db49d009c841f5ca34a888c96511ae936fd9f5533e90d8b2c4d57596f4e5641a` |
| `leaflet-1.9.4.css` | `dist/leaflet.css` in the same package | 1.9.4 | `337bfca5cabd03b39815b2700febe2b3b7edf55921c59cd49f88ecb328212303` |
| `qrcode-1.4.4.min.js` | https://cdn.jsdelivr.net/npm/qrcode@1.4.4/build/qrcode.min.js | 1.4.4 | `0e1769a0feb8c5c87f16bcfc0a2050135d9e9f9e4d5fe46194f19183a2969b9b` |
| `xlsx-0.20.3.full.min.js` | https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js | 0.20.3 | `cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41` |

Leaflet retrieved 2026-12-28, the others 2026-08-03. The npm package's integrity value is
`sha512-nxS1ynzJOmOlHp+iL3FyWqK89GtNL8U8rvlMOsQdTTssxZwCXh8N2NB3GDQOL+YR3XnWyZAxwQixURb+FA74PA==`. Its CSS has
Windows line endings; this repository stores LF, and the digest above is of the LF file (upstream:
`a7837102824184820dfa198d1ebcd109ff6d0ff9a2672a074b9a1b4d147d04c6`). The CSS names pictures for controls the page
doesn't use, so they are not here. `public/setup-map.js` extends `L.Renderer`, which is partly internal: check the map
after an upgrade. Verify with `sha256sum` before any upgrade, and record the new digest here.

`qrcode` is pinned to 1.4.4 deliberately: 1.5.x removed the standalone browser bundle from
`build/qrcode.min.js` (it became an unbundled CommonJS shim requiring a bundler, which throws
`QRCode is not defined` when loaded directly via `<script>`).

## Licences

| Library | Licence |
|---|---|
| Leaflet | BSD-2-Clause — Copyright (c) 2010-2023 Volodymyr Agafonkin, (c) 2010-2011 CloudMade. Full text: `leaflet-1.9.4.LICENSE.txt` |
| node-qrcode (`qrcode`) | MIT — Copyright (c) 2012 Ryan Day / soldair and contributors |
| SheetJS Community Edition (`xlsx`) | Apache-2.0 — Copyright (C) 2012-present SheetJS LLC |

All three licences permit redistribution. They must be reflected in the repo-level `NOTICE` /
`THIRD-PARTY-NOTICES.md` that C-36 requires (owned by the cross-cutting work package).

The `qrcode` and `xlsx` files are also vendored at `Infra-TAK/featurelink_displayconfig_assets/vendor/`;
the two components install independently, so each carries its own copy.
