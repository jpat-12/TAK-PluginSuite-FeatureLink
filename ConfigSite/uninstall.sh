#!/bin/bash
# uninstall.sh: stop the FeatureLink config site and take it out of Caddy.
#
#   sudo bash uninstall.sh
#
# Saved configs stay in the featurelink_data Docker volume, and .env stays here, so installing again
# picks up where it left off. The FeatureLink application in Authentik also stays.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[ "$(id -u)" -eq 0 ] || { echo "ERROR: run this with sudo" >&2; exit 1; }
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"

DOMAIN="$(sed -n 's#^FEATURELINK_PUBLIC_URL=https://##p' .env 2>/dev/null | tail -1)"
if [ -n "$DOMAIN" ] && [ -f "$CADDYFILE" ] && grep -qF -- "$DOMAIN {" "$CADDYFILE"; then
  cp -p "$CADDYFILE" "$CADDYFILE.before-featurelink"
  NEW="$(mktemp)"
  # Only the block install.sh added: one that proxies to this site and nothing else.
  awk -v start="$DOMAIN {" '
    $0 == start { on = 1; block = $0; next }
    on { block = block "\n" $0; if (/^}/) { on = 0; if (block !~ /\n    reverse_proxy 127\.0\.0\.1:[0-9]+\n}$/) print block }; next }
    { print }' "$CADDYFILE" > "$NEW"
  cat "$NEW" > "$CADDYFILE"
  rm -f "$NEW"
  systemctl reload caddy || echo "Reload Caddy yourself: systemctl reload caddy" >&2
  echo "==> Removed $DOMAIN from Caddy (the old file is $CADDYFILE.before-featurelink)"
fi

docker compose down
echo "==> Stopped. To delete every saved config too: docker volume rm featurelink_data"
