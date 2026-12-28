#!/bin/bash
# install.sh: add or update the FeatureLink page in a TAK Portal deployment
# (https://github.com/AdventureSeeker423/TAK-Portal), as infra-TAK deploys it
# (default folder: ~/TAK-Portal, Docker Compose).
#
# The page is where people add a config to their device: Onboarding > FeatureLink. Configs are
# made and shared on the FeatureLink site, so install ../ConfigSite first. Its installer also
# links this portal to the site.
#
# What it does:
#   1. Checks that patch-portal.js fits this portal version, and changes nothing if it doesn't.
#   2. Takes out what older versions of this module left behind (the admin page and configurator).
#      Saved configs in the data volume are never touched.
#   3. Copies the page, its routes and its two scripts, and patches the portal's own files.
#   4. Rebuilds TAK Portal with `docker compose up -d --build`.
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
    # Docker knows where a running portal was started from. $HOME is root's under sudo.
    RUNNING="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' tak-portal 2>/dev/null || true)"
    for d in "$RUNNING" "$HOME/TAK-Portal" /opt/TAK-Portal /root/TAK-Portal; do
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
# By pattern, so files from any older version of this module go too.
rm -f "$PORTAL_DIR"/routes/featurelink*.routes.js "$PORTAL_DIR"/services/featurelink*.service.js
rm -f "$PORTAL_DIR/views/featurelink-configs.ejs"
rm -rf "$PORTAL_DIR/assets/featurelink-configurator" "$PORTAL_DIR/assets/featurelink"

mkdir -p "$PORTAL_DIR/routes" "$PORTAL_DIR/services" "$PORTAL_DIR/views" "$PORTAL_DIR/assets"
cp "$SRC_DIR"/routes/featurelink*.routes.js "$PORTAL_DIR/routes/"
cp "$SRC_DIR"/services/featurelink*.service.js "$PORTAL_DIR/services/"
cp "$SRC_DIR/views/featurelink.ejs" "$PORTAL_DIR/views/"
cp -r "$SRC_DIR/assets/featurelink" "$PORTAL_DIR/assets/featurelink"
echo "==> Synced routes/services/views/assets"

# --- 4. Patch the portal's own files (idempotent; see patch-portal.js) -------
echo "==> Patching TAK Portal"
node "$SRC_DIR/patch-portal.js" "$PORTAL_DIR"

# --- 5. Rebuild + restart the stack ----------------------------------------
echo "==> Rebuilding TAK Portal (docker compose up -d --build)..."
( cd "$PORTAL_DIR" && docker compose up -d --build )
# Rebuilding makes a new container. infra-TAK's compose file puts it back on the network it shares
# with the FeatureLink site; a portal set up another way needs this.
docker network connect infratak tak-portal 2>/dev/null || true
echo "==> Done. People add configs to their devices at Onboarding > FeatureLink."
if ! ( cd "$PORTAL_DIR" && docker compose exec -T tak-portal test -f data/featurelink-configs/site.json ) 2>/dev/null; then
    echo "    This portal isn't linked to the FeatureLink site yet. Run: sudo bash $(dirname "$MODULE_DIR")/ConfigSite/install.sh"
fi
