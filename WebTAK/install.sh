#!/usr/bin/env bash
# Adds the FeatureLink viewer to WebTAK on a TAK Server, or takes it out again.
#
#   sudo ./install.sh             add or update
#   sudo ./install.sh --remove    take out
#
# Run it again after a TAK Server upgrade, which replaces WebTAK's files.
# WEBTAK_DIR sets WebTAK's folder (default /opt/tak/extract/webtak).
set -euo pipefail

webtak="${WEBTAK_DIR:-/opt/tak/extract/webtak}"
here="$(cd "$(dirname "$0")" && pwd)"
bundle=featurelink-webtak.plugin.js
folder=plugins/featurelink-viewer
manifest="$webtak/webtak-manifest.json"

action=install
case "${1:-}" in
  "") ;;
  --remove) action=remove ;;
  *) echo "Usage: $0 [--remove]" >&2; exit 2 ;;
esac
[ -f "$manifest" ] || {
  echo "$manifest not found. Run TAK Server's setup-for-extracted-war.sh first, or set WEBTAK_DIR." >&2
  exit 1
}

if [ "$action" = install ]; then
  mkdir -p "$webtak/$folder"
  install -m 644 "$here/dist/$bundle" "$webtak/$folder/$bundle"
fi

# WebTAK shows a blank page when this file is broken or unreadable, so it is checked before any
# change, replaced in one step, and keeps its owner and permissions.
python3 - "$manifest" "$folder/$bundle" "$action" <<'PY'
import json, os, shutil, sys
manifest, entry, action = sys.argv[1:]
try:
    with open(manifest, encoding="utf-8") as f:
        data = json.load(f)
    plugins = data.get("plugins") or []
    if not isinstance(plugins, list):
        raise ValueError('"plugins" is not a list')
except (ValueError, AttributeError) as error:
    sys.exit(f"{manifest} is not valid ({error}). Nothing in it was changed.")
wanted = [p for p in plugins if p != entry] + ([entry] if action == "install" else [])
if wanted != plugins:
    data["plugins"] = wanted
    shutil.copy2(manifest, manifest + ".featurelink-backup")
    before = os.stat(manifest)
    new = manifest + ".featurelink-new"
    with open(new, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.chmod(new, before.st_mode)
    os.chown(new, before.st_uid, before.st_gid)
    os.replace(new, manifest)
PY

if [ "$action" = remove ]; then
  rm -f "${webtak:?}/${folder:?}/${bundle:?}"
  rmdir "${webtak:?}/${folder:?}" 2>/dev/null || true
  echo "FeatureLink is removed. Reload WebTAK with Ctrl+Shift+R."
else
  echo "FeatureLink is installed. Reload WebTAK with Ctrl+Shift+R."
fi
