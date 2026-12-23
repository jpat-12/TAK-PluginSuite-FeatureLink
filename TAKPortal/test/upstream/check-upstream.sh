#!/usr/bin/env bash
# Does FeatureLink still fit TAK Portal? Patches real TAK Portal releases in a temp folder and
# checks each one: every edit fits, the result parses, a second run changes nothing, the access
# rules answer correctly, and removal puts every byte back. Needs git, node and network; no Docker.
#
#   bash TAKPortal/test/upstream/check-upstream.sh            # newest release of each line + main
#   bash TAKPortal/test/upstream/check-upstream.sh 2.1.12     # only these tags
#   bash TAKPortal/test/upstream/check-upstream.sh --all      # every release since 1.3.22
set -euo pipefail

MODULE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
UPSTREAM="${TAK_PORTAL_REPO:-https://github.com/AdventureSeeker423/TAK-Portal.git}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

git clone -q --bare "$UPSTREAM" "$WORK/repo.git"
# First supported release is 1.3.22 (it added the MOU sidebar link the patch sits next to).
# 1.3.38's tag has no permission code at all (none of the files match), so it is skipped.
supported() {
  git -C "$WORK/repo.git" tag | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V |
    awk -F. '($1==1 && $2==3 && $3>=22 && $3!=38) || ($1==1 && $2>3) || $1>=2'
}
if [ "${1:-}" = "--all" ]; then
  mapfile -t REFS < <(supported; echo main)
elif [ "$#" -gt 0 ]; then
  REFS=("$@")
else
  mapfile -t REFS < <(supported | awk -F. '{last[$1"."$2]=$0} END{for (k in last) print last[k]}' | sort -V; echo main)
fi

failed=0
for ref in "${REFS[@]}"; do
  p="$WORK/portal"; rm -rf "$p" "$WORK/before" "$WORK/once"; mkdir "$p"
  git -C "$WORK/repo.git" archive "$ref" server.js services views/partials package.json | tar x -C "$p"
  cp -r "$p" "$WORK/before"
  # Not `if ( ... )`: bash ignores set -e inside an if condition, which would hide failures.
  set +e
  (
    set -e
    node "$MODULE/patch-portal.js" "$p" >/dev/null
    for f in server.js services/permissions.registry.js services/portalAuth.middleware.js; do node --check "$p/$f"; done
    node - "$p" <<'JS'
const reg = require(process.argv[2] + "/services/permissions.registry.js");
const need = (p) => JSON.stringify(reg.getRequiredPermissionsForRequest(p, "GET"));
const want = {
  "/featurelink": "[]", "/api/featurelink/configs": "[]", "/featurelink-configs/configurator": "[]",
  "/api/featurelink/admin/datasets": "[]", "/featurelink-configs": '["page.featurelink_configs"]',
};
for (const [p, w] of Object.entries(want)) if (need(p) !== w) throw new Error(`${p} needs ${need(p)}, expected ${w}`);
if (!reg.isValidPermissionId("page.featurelink_configs")) throw new Error("permission not registered");
JS
    cp -r "$p" "$WORK/once"
    node "$MODULE/patch-portal.js" "$p" >/dev/null
    diff -r "$WORK/once" "$p"
    node "$MODULE/patch-portal.js" --remove "$p" >/dev/null
    diff -r "$WORK/before" "$p"
  )
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then echo "ok    TAK Portal $ref"; else echo "FAIL  TAK Portal $ref"; failed=1; fi
done
exit "$failed"
