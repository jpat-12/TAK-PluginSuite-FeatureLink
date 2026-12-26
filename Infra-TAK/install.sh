#!/bin/bash
# install.sh — install/update the FeatureLink Display Configurator module into
# a running infra-TAK console.
#
# What it does:
#   1. If this checkout tracks a git remote, pulls the latest first (no-op
#      otherwise — e.g. when run from inside the TAK-PluginSuite-FeatureLink
#      monorepo checkout rather than a standalone module repo).
#   2. Works out the app.py patch on a copy, before anything in the console is
#      touched. If this infra-TAK version doesn't fit, it stops there.
#   3. Moves featurelink_displayconfig.py + featurelink_displayconfig_assets/
#      (index.html, vendored libraries, bundled iconsets) and then the patched
#      app.py into the infra-TAK install directory. The patch is idempotent —
#      safe to re-run; also migrates any pre-v1.2.0 patches to the current
#      route/icon. It makes app.py:
#        a. register the module's routes at startup, just before app.py's
#           "if __name__ == '__main__'" block
#        b. add a "FeatureLink" link to the console sidebar, pointing at the
#           /featurelink hub (saved configs list + Display Configurator)
#        c. add a module card for it on the console home page (detect_modules()),
#           sorted last (priority 999)
#   4. Restarts the takwerx-console systemd service so the link appears
#      immediately.
#
# Usage:
#   sudo bash install.sh

set -euo pipefail

MODULE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONSOLE_SERVICE="${CONSOLE_SERVICE:-takwerx-console}"

if [ "$(id -u)" -ne 0 ]; then
    echo "ERROR: run as root (sudo bash $0 $*)" >&2
    exit 1
fi

# --- 1. Self-update, if this checkout tracks a git remote -----------------
# Checked via `git -C` rather than a literal `.git` directory test: with the
# recommended sparse-checkout install, .git lives at the TAK-PluginSuite-FeatureLink
# root, not inside Infra-TAK/ itself — `git -C` still finds it by walking up.
if git -C "$MODULE_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "==> Updating module checkout at $MODULE_DIR..."
    git -C "$MODULE_DIR" pull --ff-only || echo "    ⚠ git pull failed — continuing with the files on disk" >&2
fi
SRC_DIR="$MODULE_DIR"

# --- 2. Locate the infra-TAK install (same search as other modules) -------
# The service knows which folder it runs from. Ask it first: consoles that moved to
# their own user run from /opt/infratak and can leave the old checkout behind.
CONSOLE_DIR="$(systemctl show -p WorkingDirectory --value "$CONSOLE_SERVICE" 2>/dev/null || true)"
[ -n "$CONSOLE_DIR" ] && [ -f "$CONSOLE_DIR/app.py" ] || CONSOLE_DIR=""
[ -n "$CONSOLE_DIR" ] || for d in /opt/infratak /opt/infra-TAK /opt/infra-tak /root/infra-TAK /root/infra-tak "$HOME/infra-TAK" "$HOME/infra-tak"; do
    if [ -f "$d/app.py" ]; then
        CONSOLE_DIR="$d"; break
    fi
done
if [ -z "$CONSOLE_DIR" ]; then
    CONSOLE_DIR="$(find /root /home /opt -maxdepth 3 -name app.py -path '*infra*' 2>/dev/null | head -1 | xargs -r dirname || true)"
fi
if [ -z "$CONSOLE_DIR" ]; then
    echo "ERROR: could not find an infra-TAK install (looked for app.py under /opt, /root, \$HOME)." >&2
    exit 1
fi
echo "==> infra-TAK console: $CONSOLE_DIR"

# --- 3. Stage everything next to the console, changing nothing yet --------
for f in featurelink_displayconfig.py featurelink_displayconfig_assets/{index.html,vendor,icons}; do
    [ -e "$SRC_DIR/$f" ] || { echo "ERROR: $SRC_DIR/$f is missing from this checkout. Nothing was changed." >&2; exit 1; }
done
# Inside CONSOLE_DIR so that step 4 only renames, which can't run out of disk halfway.
STAGE="$(mktemp -d "$CONSOLE_DIR/.featurelink-install.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

cp -p "$CONSOLE_DIR/app.py" "$STAGE/app.py"
if ! python3 -W ignore - "$STAGE/app.py" <<'PYEOF'
import ast
import re
import sys

path = sys.argv[1]
with open(path, 'r', encoding='utf-8') as f:
    src = f.read()

# --- Migrate any pre-v1.2.0 patches (old route /featurelink-display-config,
# old tak.gov-logo icon_url) before applying the current ones below. ---------
_OLD_ICON_CONST = "FEATURELINK_DISPLAYCONFIG_ICON_URL = 'https://tak.gov/assets/logos/brand-06b80939.svg'\n"
if _OLD_ICON_CONST in src:
    src = src.replace(_OLD_ICON_CONST, '')
    print("    - migrated: removed old icon_url constant")

_OLD_NAV_LINK = (
    "    parts.append(link('/featurelink-display-config', "
    "f'<img src=\"{html.escape(FEATURELINK_DISPLAYCONFIG_ICON_URL)}\" alt=\"FeatureLink Display Config\" "
    "class=\"nav-icon\" style=\"height:24px;width:auto;max-width:48px;object-fit:contain;display:block\">"
    "<span>FeatureLink Display Config</span>', 'FeatureLink Display Config'))\n"
)
if _OLD_NAV_LINK in src:
    src = src.replace(_OLD_NAV_LINK, '')
    print("    - migrated: removed old sidebar nav link")

_OLD_MODULE_ENTRY = (
    "    # FeatureLink Display Config — static configurator page; installed once\n"
    "    # this module's routes are registered (no separate deploy/running state)\n"
    "    modules['featurelink_displayconfig'] = {\n"
    "        'name': 'FeatureLink Display Config',\n"
    "        'installed': True,\n"
    "        'running': True,\n"
    "        'description': 'Build & save FeatureLink display configs — symbology, labels, popups, QR export',\n"
    "        'icon': '\\U0001f3a8',\n"
    "        'icon_url': FEATURELINK_DISPLAYCONFIG_ICON_URL,\n"
    "        'route': '/featurelink-display-config',\n"
    "        'priority': 2,\n"
    "    }\n"
)
if _OLD_MODULE_ENTRY in src:
    src = src.replace(_OLD_MODULE_ENTRY, '')
    print("    - migrated: removed old home page module card entry")

MARKER = '[featurelink_displayconfig] Failed to register'
if MARKER not in src:
    # app.py also holds other scripts as strings, some with a __main__ block of their
    # own, so find the real one by parsing instead of searching the text.
    main = None
    for node in ast.parse(src).body:
        if (isinstance(node, ast.If) and isinstance(node.test, ast.Compare)
                and getattr(node.test.left, 'id', '') == '__name__'):
            main = node
    if main is None:
        print("ERROR: could not find the __main__ block at the end of app.py", file=sys.stderr)
        sys.exit(1)
    lines = src.split('\n')
    at = main.lineno - 1
    while lines[at - 1].startswith('#'):
        at -= 1
    block = (
        "\ntry:\n"
        "    import featurelink_displayconfig as _featurelink_displayconfig_module\n"
        "    _featurelink_displayconfig_module.register_routes(app, login_required)\n"
        "except Exception as _e:\n"
        "    print(f'[featurelink_displayconfig] Failed to register FeatureLink Display Config module: {_e}', flush=True)\n"
    )
    src = '\n'.join(lines[:at]) + '\n' + block + '\n'.join(lines[at:])
    print("    + registered featurelink_displayconfig.register_routes()")
else:
    print("    = module registration already present")

# FeatureLink's own icon (same layered-map mark as the ATAK plugin's launcher
# icon) as an inline SVG data URI — no external asset/network dependency,
# same convention infra-TAK uses for other modules' icon_data (e.g. CloudTAK).
ICON_DATA = (
    'data:image/svg+xml;base64,'
    'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0OCA0OCI+'
    'PHBhdGggZmlsbD0iIzAwOTlDQyIgZD0iTTI0LDQwIEw0LDMyIEwyNCwyNCBMNDQsMzIgWiIvPjxwYXRo'
    'IGZpbGw9IiMwMEJCRUUiIGQ9Ik0yNCwzMiBMNCwyNCBMMjQsMTYgTDQ0LDI0IFoiLz48cGF0aCBmaWxs'
    'PSIjRkZGRkZGIiBkPSJNMjQsMjQgTDQsMTYgTDI0LDggTDQ0LDE2IFoiLz48L3N2Zz4='
)

NAV_LINK = (
    "    parts.append(link('/featurelink', "
    "f'<img src=\"{FEATURELINK_ICON_DATA}\" alt=\"FeatureLink\" "
    "class=\"nav-icon\" style=\"height:24px;width:auto;max-width:48px;object-fit:contain;display:block\">"
    "<span>FeatureLink</span>', 'FeatureLink'))\n"
)
ANCHOR_LINE = '    parts.append(link(\'/marketplace\', \'<span class="nav-icon material-symbols-outlined">shopping_cart</span>Marketplace\'))\n'
if NAV_LINK not in src:
    if ANCHOR_LINE not in src:
        print("ERROR: could not find Marketplace nav-link anchor in render_sidebar()", file=sys.stderr)
        sys.exit(1)
    src = src.replace(ANCHOR_LINE, NAV_LINK + ANCHOR_LINE, 1)
    print("    + injected sidebar nav link")
else:
    print("    = sidebar nav link already present")

ICON_CONST = f"FEATURELINK_ICON_DATA = '{ICON_DATA}'\n"
if ICON_CONST not in src:
    # Any value: it was a tak.gov address and is now a file the console serves itself.
    m = re.search(r"^TAK_LOGO_URL = .*\n", src, re.M)
    if not m:
        print("ERROR: could not find TAK_LOGO_URL constant in app.py", file=sys.stderr)
        sys.exit(1)
    src = src[:m.end()] + ICON_CONST + src[m.end():]
    print("    + added FEATURELINK_ICON_DATA constant")
else:
    print("    = icon constant already present")

MODULE_ENTRY_MARKER = "modules['featurelink_displayconfig']"
if MODULE_ENTRY_MARKER not in src:
    # Anchor on the TAK Server entry rather than esri_cot_bridge: it's a
    # simple, stable dict assignment (`modules['takserver'] = {...}`, no
    # extra keys/comments) present in every detect_modules(), so it's far
    # less likely to drift across infra-TAK versions than a multi-line block
    # whose interior keys/comments change more often. Non-greedy + DOTALL
    # since the literal itself may wrap across a couple of lines.
    m = re.search(r"modules\['takserver'\] = \{.*?\}\n", src, re.S)
    if not m:
        print("ERROR: could not find modules['takserver'] entry in detect_modules()", file=sys.stderr)
        sys.exit(1)
    MODULE_ENTRY = (
        "    # FeatureLink — hub page (saved dataset configs + Display Configurator);\n"
        "    # installed once this module's routes are registered (no separate\n"
        "    # deploy/running state). priority 999 = always last on the home page.\n"
        "    modules['featurelink_displayconfig'] = {\n"
        "        'name': 'FeatureLink',\n"
        "        'installed': True,\n"
        "        'running': True,\n"
        "        'description': 'Build & save FeatureLink display configs — symbology, labels, popups, QR export',\n"
        "        'icon': '\\U0001f3a8',\n"
        "        'icon_data': FEATURELINK_ICON_DATA,\n"
        "        'route': '/featurelink',\n"
        "        'priority': 999,\n"
        "    }\n"
    )
    src = src[:m.end()] + MODULE_ENTRY + src[m.end():]
    print("    + added home page module card entry")
else:
    print("    = home page module card entry already present")

# Note: no name-label whitelist patch needed — that template conditional only
# hides the name for modules using icon_url; ours uses icon_data (like
# CloudTAK), which always shows the name label already.

compile(src, 'app.py', 'exec')  # a console that can't start is worse than no FeatureLink

with open(path, 'w', encoding='utf-8') as f:
    f.write(src)
PYEOF
then
    CONSOLE_VERSION="$(sed -nE 's/^VERSION *= *"([^"]+)".*/\1/p' "$CONSOLE_DIR/app.py" | head -1)"
    echo "ERROR: this module does not fit infra-TAK ${CONSOLE_VERSION:-(unknown version)}. Nothing was changed." >&2
    exit 1
fi

mkdir "$STAGE/assets"
cp "$SRC_DIR/featurelink_displayconfig.py" "$STAGE/"
cp -r "$SRC_DIR/featurelink_displayconfig_assets/"{index.html,vendor,icons} "$STAGE/assets/"
# The console may run as its own user; give the files the owner app.py has.
chown -R --reference="$CONSOLE_DIR/app.py" "$STAGE"

# --- 4. Move it all into place, app.py last ------------------------------
if [ -e "$CONSOLE_DIR/featurelink_displayconfig_assets" ]; then
    mv "$CONSOLE_DIR/featurelink_displayconfig_assets" "$STAGE/old-assets"
fi
mv "$STAGE/assets" "$CONSOLE_DIR/featurelink_displayconfig_assets"
mv -f "$STAGE/featurelink_displayconfig.py" "$CONSOLE_DIR/featurelink_displayconfig.py"
mv -f "$STAGE/app.py" "$CONSOLE_DIR/app.py"
MODULE_VERSION="$(sed -nE "s/^__version__ *= *'([^']+)'.*/\1/p" "$CONSOLE_DIR/featurelink_displayconfig.py")"
echo "==> Installed featurelink_displayconfig.py (v${MODULE_VERSION:-unknown}) + featurelink_displayconfig_assets/"

# --- 5. Restart the console service ---------------------------------------
# See infra-TAK modules' install scripts for why this uses systemd-run
# --no-block rather than a direct `systemctl restart`: a direct restart kills
# this whole process tree (including whatever invoked this script) before it
# can finish or report back.
if command -v systemd-run >/dev/null 2>&1; then
    systemd-run --no-block --collect --quiet -- systemctl restart "$CONSOLE_SERVICE" 2>/dev/null \
        && echo "==> Restart of $CONSOLE_SERVICE scheduled (applies within a few seconds)" \
        || echo "    ⚠ Could not schedule restart of $CONSOLE_SERVICE — restart it manually" >&2
else
    (systemctl restart "$CONSOLE_SERVICE" 2>/dev/null &)
    echo "==> Restart of $CONSOLE_SERVICE requested (systemd-run unavailable, backgrounded instead)"
fi

echo ""
echo "✓ FeatureLink Display Config module installed. Open the console and look"
echo "  for 'FeatureLink' in the sidebar."
