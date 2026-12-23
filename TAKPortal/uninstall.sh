#!/bin/bash
# uninstall.sh: take the FeatureLink page out of TAK Portal. Undoes install.sh's edits, deletes the
# copied files and rebuilds. Does NOT delete data/featurelink-configs/ (the link to the FeatureLink
# site, and configs saved by older versions). The FeatureLink site itself keeps running.
#
# Usage:
#   bash uninstall.sh [/path/to/TAK-Portal]

set -euo pipefail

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
    echo "ERROR: could not find a TAK Portal install. Pass the path explicitly: bash uninstall.sh /path/to/TAK-Portal" >&2
    exit 1
fi
echo "==> TAK Portal: $PORTAL_DIR"

MODULE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
node "$MODULE_DIR/patch-portal.js" --remove "$PORTAL_DIR"

# By pattern, not a hand-kept list: a list that missed some files used to leave the icon upload
# and ArcGIS fetch code behind.
rm -f "$PORTAL_DIR"/routes/featurelink*.routes.js
rm -f "$PORTAL_DIR"/services/featurelink*.service.js
rm -f "$PORTAL_DIR/views/featurelink-configs.ejs" "$PORTAL_DIR/views/featurelink.ejs"
rm -rf "$PORTAL_DIR/assets/featurelink" "$PORTAL_DIR/assets/featurelink-configurator"
echo "==> Removed module files"

echo "==> Rebuilding TAK Portal (docker compose up -d --build)..."
( cd "$PORTAL_DIR" && docker compose up -d --build )
echo "==> Done. Saved configs (if any) remain under $PORTAL_DIR/data/featurelink-configs/ — remove by hand if you want them gone too."
