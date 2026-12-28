#!/usr/bin/env bash
# Makes the source zip that TAK.gov builds and signs (tak.gov, "Third Party Pipeline").
#
#   scripts/tpc-source-zip.sh 5.6 [output folder]
#   (the same for 5.7, 5.8 and 5.9)
#
# The pipeline wants one Gradle project in one top-level folder, so this puts ATAK-shared and
# the ATAK tree together. It reads the last commit, never the working folder, so local.properties,
# keys and build output cannot get in.
set -euo pipefail

target="${1:-}"
case "$target" in 5.6|5.7|5.8|5.9) ;; *) echo "Usage: $0 <5.6|5.7|5.8|5.9> [output folder]" >&2; exit 2 ;; esac
root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
mkdir -p "${2:-$root}"
out="$(cd "${2:-$root}" && pwd)"
tree="ATAK$target"
version="$(git -C "$root" show "HEAD:versions/atak$target" | tr -d '[:space:]')"
if [ -n "$(git -C "$root" status --porcelain -- "$tree" ATAK-shared)" ]; then
  echo "Commit your changes in $tree and ATAK-shared first. The zip is made from the last commit." >&2
  exit 1
fi

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
git -C "$root" archive HEAD "$tree" ATAK-shared | tar -x -C "$work"
app="$work/FeatureLink"
mv "$work/$tree" "$app"
cp -R "$work/ATAK-shared/src/." "$app/app/src/"
cp "$work/ATAK-shared/signing.gradle" "$app/"
chmod +x "$app/gradlew"
# Developer notes and the test-only Android stubs are no use to the pipeline.
rm -rf "$app/app/src/jvmStubs" "$app/docs" "$app/WORKSTATUS.md"

fail() { echo "NOT made: $1" >&2; exit 1; }
for f in README.md build.gradle settings.gradle gradle.properties gradlew signing.gradle \
    gradle/wrapper/gradle-wrapper.jar app/build.gradle app/proguard-gradle.txt \
    app/proguard-gradle-repackage.txt app/src/main/AndroidManifest.xml \
    app/src/main/java/com/atakmap/android/featurelink/ShareImportResolver.java \
    app/src/main/java/com/atakmap/android/featurelink/FeatureLinkMapComponent.java; do
  [ -f "$app/$f" ] || fail "$f is missing"
done
grep -q 'com.atakmap.app.component' "$app/app/src/main/AndroidManifest.xml" ||
  fail "the manifest has no com.atakmap.app.component activity"
bad="$(cd "$app" && find . \( -name '*.jar' -o -name '*.aar' -o -name '*.jks' -o -name '*keystore*' \
  -o -name '*.apk' -o -name local.properties -o -name .takdev \) ! -path ./gradle/wrapper/gradle-wrapper.jar)"
[ -z "$bad" ] || fail "these files must not be sent: $bad"

zip="$out/FeatureLink-$version-ATAK-$target-source.zip"
rm -f "$zip"
(cd "$work" && zip -qr -X "$zip" FeatureLink)
echo "$zip"
