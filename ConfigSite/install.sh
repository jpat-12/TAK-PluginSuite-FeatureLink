#!/bin/bash
# install.sh: install or update the FeatureLink config site on an infra-TAK server.
#
#   sudo bash install.sh [options]
#
#   --domain HOST          the site's address           (default: featurelink.<your domain>)
#   --authentik-host HOST  Authentik's address          (default: read from infra-TAK)
#   --admin-groups "A,B"   groups that are admins here  (default: authentik Admins)
#   --cloudtak-url URL     shows "Open in CloudTAK"
#   --ca-file FILE         a private certificate authority Authentik's certificate comes from
#   --no-caddy             don't touch Caddy; print the lines to add instead
#
# What it does:
#   1. Builds the site and registers it in Authentik as its own application.
#   2. Starts it on 127.0.0.1 only.
#   3. Brings over configs from the older TAK Portal module, and links TAK Portal to the site.
#   4. Publishes the site in Caddy, below infra-TAK's "User-added blocks" line, which infra-TAK
#      keeps when it rewrites the file. The old file is put back if Caddy refuses the new one.
#
# Safe to run again. That is also how you update.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077

DOMAIN="" AUTHENTIK_HOST="" ADMIN_GROUPS="" CLOUDTAK_URL="" CA_FILE="" USE_CADDY=1
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
PORTAL_CONTAINER="${PORTAL_CONTAINER:-tak-portal}"
PORTAL_DATA=/usr/src/app/data/featurelink-configs

die() { echo "ERROR: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
  case "$1" in
    --domain|--authentik-host|--admin-groups|--cloudtak-url|--ca-file)
      [ $# -ge 2 ] || die "$1 needs a value"
      case "$1" in
        --domain) DOMAIN="$2" ;;
        --authentik-host) AUTHENTIK_HOST="$2" ;;
        --admin-groups) ADMIN_GROUPS="$2" ;;
        --cloudtak-url) CLOUDTAK_URL="$2" ;;
        --ca-file) CA_FILE="$2" ;;
      esac
      shift 2 ;;
    --no-caddy) USE_CADDY=0; shift ;;
    *) die "unknown option: $1" ;;
  esac
done
[ "$(id -u)" -eq 0 ] || die "run this with sudo"
docker compose version >/dev/null 2>&1 || die "Docker with the compose plugin is needed"

# --- Settings: options first, then the .env from last time, then infra-TAK -----------------------
saved() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -1 || true; }
keep() { # keep NAME VALUE: put one setting in .env, replacing the old line
  case "$2" in *$'\n'*) die "$1 can't contain a line break" ;; esac
  { grep -v "^$1=" .env || true; printf '%s=%s\n' "$1" "$2"; } > .env.new
  mv .env.new .env
}

INFRATAK_DIR=""
for d in "${INFRATAK_DIR_OVERRIDE:-}" /opt/infra-TAK /opt/infra-tak /root/infra-TAK /root/infra-tak /home/*/infra-TAK /home/*/infra-tak; do
  if [ -n "$d" ] && [ -f "$d/.config/settings.json" ]; then INFRATAK_DIR="$d"; break; fi
done
infratak() { # infratak KEY: one value from infra-TAK's settings
  [ -n "$INFRATAK_DIR" ] || return 0
  python3 -c 'import json,sys; print(str(json.load(open(sys.argv[1])).get(sys.argv[2]) or "").strip())' \
    "$INFRATAK_DIR/.config/settings.json" "$1"
}
FQDN="$(infratak fqdn)"

if [ -z "$DOMAIN" ]; then DOMAIN="$(saved FEATURELINK_PUBLIC_URL)"; DOMAIN="${DOMAIN#https://}"; fi
if [ -z "$DOMAIN" ] && [ -n "$FQDN" ]; then DOMAIN="featurelink.$FQDN"; fi
[ -n "$DOMAIN" ] || die "couldn't find this server's domain. Use --domain featurelink.example.org"
[ -n "$AUTHENTIK_HOST" ] || AUTHENTIK_HOST="$(saved AUTHENTIK_HOST)"
if [ -z "$AUTHENTIK_HOST" ] && [ -n "$FQDN" ]; then
  AUTHENTIK_HOST="$(infratak authentik_domain)"
  case "$AUTHENTIK_HOST" in
    "") AUTHENTIK_HOST="tak.$FQDN" ;;
    *.*) ;;
    *) AUTHENTIK_HOST="$AUTHENTIK_HOST.$FQDN" ;;
  esac
fi
[ -n "$AUTHENTIK_HOST" ] || die "couldn't find Authentik. Use --authentik-host tak.example.org"
for h in "$DOMAIN" "$AUTHENTIK_HOST"; do
  [[ "$h" =~ ^[A-Za-z0-9.-]+$ ]] || die "'$h' is not a host name"
done
echo "==> FeatureLink: https://$DOMAIN   Authentik: https://$AUTHENTIK_HOST"

touch .env
mkdir -p ca && chmod 755 ca
keep FEATURELINK_PUBLIC_URL "https://$DOMAIN"
keep AUTHENTIK_HOST "$AUTHENTIK_HOST"
if [ -n "$ADMIN_GROUPS" ]; then keep FEATURELINK_ADMIN_GROUPS "$ADMIN_GROUPS"
elif [ -z "$(saved FEATURELINK_ADMIN_GROUPS)" ]; then keep FEATURELINK_ADMIN_GROUPS "authentik Admins"; fi
[ -z "$CLOUDTAK_URL" ] || keep FEATURELINK_CLOUDTAK_URL "$CLOUDTAK_URL"
[ -n "$(saved FEATURELINK_PORTAL_TOKEN)" ] || keep FEATURELINK_PORTAL_TOKEN "$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
if [ -n "$CA_FILE" ]; then
  install -m 644 "$CA_FILE" ca/ca.pem
  keep NODE_EXTRA_CA_CERTS /app/ca/ca.pem
fi

# --- 1. Build, and register with Authentik -------------------------------------------------------
docker network inspect infratak >/dev/null 2>&1 || docker network create infratak >/dev/null
echo "==> Building"
docker compose build -q

if [ -z "$(saved OIDC_CLIENT_SECRET)" ] || [ -n "${AUTHENTIK_API_TOKEN:-}" ]; then
  if [ -z "${AUTHENTIK_API_TOKEN:-}" ]; then
    for f in "${AUTHENTIK_ENV:-}" "${INFRATAK_DIR%/*}/authentik/.env" /root/authentik/.env /home/*/authentik/.env; do
      [ -n "$f" ] && [ -f "$f" ] || continue
      AUTHENTIK_API_TOKEN="$(sed -nE "s/^AUTHENTIK_BOOTSTRAP_TOKEN=[\"']?([^\"']*)[\"']?$/\1/p" "$f" | tail -1)"
      [ -z "$AUTHENTIK_API_TOKEN" ] || break
    done
  fi
  [ -n "${AUTHENTIK_API_TOKEN:-}" ] || die "no Authentik API token found. Make one in Authentik (Directory > Tokens, intent API) and run: sudo AUTHENTIK_API_TOKEN=... bash install.sh"
  echo "==> Registering with Authentik"
  export AUTHENTIK_API_TOKEN AUTHENTIK_URL="https://$AUTHENTIK_HOST"
  CLIENT="$(docker compose run --rm --no-deps -T -e AUTHENTIK_API_TOKEN -e AUTHENTIK_URL featurelink-site node scripts/setup-authentik.js)" \
    || die "Authentik was not set up. Nothing was published."
  unset AUTHENTIK_API_TOKEN
  for k in OIDC_ISSUER OIDC_CLIENT_ID OIDC_CLIENT_SECRET; do
    v="$(sed -n "s/^$k=//p" <<<"$CLIENT")"
    [ -n "$v" ] || die "Authentik didn't return $k"
    keep "$k" "$v"
  done
fi

# --- 2. Start ------------------------------------------------------------------------------------
echo "==> Starting"
docker compose up -d --wait

# --- 3. TAK Portal -------------------------------------------------------------------------------
if docker inspect "$PORTAL_CONTAINER" >/dev/null 2>&1; then
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  if [ -z "$(saved PORTAL_IMPORTED)" ] && docker cp "$PORTAL_CONTAINER:$PORTAL_DATA" "$WORK/portal" >/dev/null 2>&1; then
    chmod -R a+rX "$WORK/portal"
    docker compose run --rm --no-deps -T -v "$WORK/portal:/import:ro" featurelink-site node scripts/import-portal.js /import
    keep PORTAL_IMPORTED yes
  fi
  docker network connect infratak "$PORTAL_CONTAINER" 2>/dev/null || true
  # In TAK Portal's data volume, so it outlives updates and needs no change to its compose file.
  mkdir -p "$WORK/link/featurelink-configs"
  chmod 755 "$WORK/link/featurelink-configs"  # docker cp gives the portal's folder this mode
  printf '{"siteUrl":"https://%s","apiUrl":"http://featurelink-site:8095","token":"%s"}\n' \
    "$DOMAIN" "$(saved FEATURELINK_PORTAL_TOKEN)" > "$WORK/link/featurelink-configs/site.json"
  docker cp "$WORK/link/featurelink-configs" "$PORTAL_CONTAINER:${PORTAL_DATA%/*}/" >/dev/null
  echo "==> TAK Portal is linked. Run 'bash ../TAKPortal/install.sh' to give it the FeatureLink page."
else
  echo "==> No $PORTAL_CONTAINER container here, so TAK Portal was not linked"
fi

# --- 4. Caddy ------------------------------------------------------------------------------------
MARKER="# --- User-added blocks (do not remove) ---"
PORT="$(saved HOST_PORT)"
site_block() {
  echo "$DOMAIN {"
  [ -z "${TLS_LINE:-}" ] || printf '%s\n' "$TLS_LINE"
  printf '    reverse_proxy 127.0.0.1:%s\n}\n' "${PORT:-8095}"
}
if [ "$USE_CADDY" -eq 1 ] && [ -f "$CADDYFILE" ] && grep -qF -- "$MARKER" "$CADDYFILE"; then
  if grep -qE "^$(sed 's/\./\\./g' <<<"$DOMAIN") \{" "$CADDYFILE"; then
    echo "==> Caddy already has $DOMAIN"
  else
    # With its own certificate instead of Let's Encrypt, infra-TAK puts a tls line in every site.
    TLS_LINE="$(awk -v host="$AUTHENTIK_HOST" '$0 == host " {" {on=1; next} on && /^}/ {exit} on && /^    tls [^{]*$/ {print; exit}' "$CADDYFILE")"
    BACKUP="$CADDYFILE.before-featurelink"
    LOG="$(mktemp)"
    cp -p "$CADDYFILE" "$BACKUP"
    { echo; site_block; } >> "$CADDYFILE"
    if caddy validate --config "$CADDYFILE" --adapter caddyfile >"$LOG" 2>&1 && systemctl reload caddy; then
      echo "==> Published in Caddy"
    else
      cat "$BACKUP" > "$CADDYFILE"
      systemctl reload caddy || true
      tail -5 "$LOG" >&2
      die "Caddy refused the new site, so its file was put back as it was."
    fi
  fi
else
  echo "==> Add this to your web server's settings (shown for Caddy):"
  site_block
fi

echo
echo "Done. Point $DOMAIN at this server in DNS if it isn't yet, then open https://$DOMAIN"
echo "Admins are the members of: $(saved FEATURELINK_ADMIN_GROUPS)"
