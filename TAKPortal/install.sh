#!/bin/bash
# install.sh — install/update the FeatureLink Configs module into a running
# TAK Portal deployment (https://github.com/AdventureSeeker423/TAK-Portal),
# as deployed by infra-TAK (default install dir: ~/TAK-Portal, Docker Compose).
#
# What it does:
#   1. If this checkout tracks a git remote, pulls the latest first (no-op
#      when run from inside the TAK-PluginSuite-FeatureLink monorepo).
#   2. Copies routes/*.js and services/*.js into TAK Portal's routes/ and
#      services/, the two views/*.ejs into TAK Portal's views/, and the ported
#      Display Configurator (index.html + iconsets) into TAK Portal's assets/.
#   3. Runs patch-portal.js, which adds the FeatureLink permission, access rules,
#      routes, pages and sidebar links to TAK Portal's own files. It checks that
#      every edit fits first and changes nothing if one doesn't. Safe to re-run.
#   4. Runs `docker compose up -d --build` in the TAK Portal directory so the
#      patched files are baked into a rebuilt image (matches what `./takportal
#      update` does).
#
# Administration → FeatureLink Configs is the full Display Configurator
# (upload/URL data, symbology, labels, popups, QR sharing) — the same tool
# infra-TAK runs, ported in as its own copy rather than a hand-built form.
# Field users browse the saved configs at Onboarding → FeatureLink and
# download or Open in ATAK through their own already-Authentik-gated browser
# session — the FeatureLink ATAK/WinTAK plugin itself never makes its own
# network call here, so there's no separate token/API auth for it to need.
#
# Usage:
#   bash install.sh [/path/to/TAK-Portal]

set -euo pipefail

MODULE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# --- 1. Self-update, if this checkout tracks a git remote -----------------
if git -C "$MODULE_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "==> Updating module checkout at $MODULE_DIR..."
    git -C "$MODULE_DIR" pull --ff-only || echo "    ⚠ git pull failed — continuing with the files on disk" >&2
fi
SRC_DIR="$MODULE_DIR"

# --- 2. Locate the TAK Portal install -------------------------------------
PORTAL_DIR="${1:-}"
if [ -z "$PORTAL_DIR" ]; then
    for d in "$HOME/TAK-Portal" /opt/TAK-Portal /root/TAK-Portal; do
        if [ -f "$d/server.js" ]; then
            PORTAL_DIR="$d"; break
        fi
    done
fi
if [ -z "$PORTAL_DIR" ] || [ ! -f "$PORTAL_DIR/server.js" ]; then
    echo "ERROR: could not find a TAK Portal install (looked for server.js under ~/TAK-Portal, /opt/TAK-Portal, /root/TAK-Portal)." >&2
    echo "       Pass the path explicitly: bash install.sh /path/to/TAK-Portal" >&2
    exit 1
fi
echo "==> TAK Portal: $PORTAL_DIR"

# Check before copying anything: a portal this module doesn't fit is left exactly as it was.
node "$SRC_DIR/patch-portal.js" --check "$PORTAL_DIR"

# --- 3. Sync module files --------------------------------------------------
mkdir -p "$PORTAL_DIR/routes" "$PORTAL_DIR/services" "$PORTAL_DIR/views"

# Migrate off the old hand-built catalog (superseded by the ported configurator below)
rm -f "$PORTAL_DIR/routes/featurelinkConfigsAdmin.routes.js"
rm -f "$PORTAL_DIR/services/featurelinkConfigs.service.js"

cp -f "$SRC_DIR/routes/featurelinkDatasetsAdmin.routes.js" "$PORTAL_DIR/routes/"
cp -f "$SRC_DIR/routes/featurelinkConfigurator.routes.js" "$PORTAL_DIR/routes/"
cp -f "$SRC_DIR/routes/featurelinkCustomIcons.routes.js" "$PORTAL_DIR/routes/"
cp -f "$SRC_DIR/routes/featurelinkBrowse.routes.js" "$PORTAL_DIR/routes/"
# Every featurelink*.service.js, not a hand-kept list: the routes also require the access, CSRF,
# HTTP, rate-limit, safe-fetch and client-links services, and a list that missed one left the
# portal failing to boot with "Cannot find module".
for svc in "$SRC_DIR"/services/featurelink*.service.js; do
  cp -f "$svc" "$PORTAL_DIR/services/"
done
cp -f "$SRC_DIR/views/featurelink-configs.ejs" "$PORTAL_DIR/views/"
cp -f "$SRC_DIR/views/featurelink.ejs" "$PORTAL_DIR/views/"

# The ported Display Configurator (index.html + bundled iconsets) — same asset
# infra-TAK's Infra-TAK/featurelink_displayconfig_assets/ serves, copied in as-is
# except for its three hardcoded URL references (see index.html's edit comments).
mkdir -p "$PORTAL_DIR/assets"
rm -rf "$PORTAL_DIR/assets/featurelink-configurator"
cp -r "$SRC_DIR/assets/featurelink-configurator" "$PORTAL_DIR/assets/featurelink-configurator"

echo "==> Synced routes/services/views/assets"

# --- 4. Patch the portal's own files (idempotent; see patch-portal.js) -------
echo "==> Patching TAK Portal"
node "$SRC_DIR/patch-portal.js" "$PORTAL_DIR"

# --- 5. Rebuild + restart the stack ----------------------------------------
echo "==> Rebuilding TAK Portal (docker compose up -d --build)..."
( cd "$PORTAL_DIR" && docker compose up -d --build )
echo "==> Done. FeatureLink Configs is live: Onboarding → FeatureLink (everyone), Administration → FeatureLink Configs (admins)."
