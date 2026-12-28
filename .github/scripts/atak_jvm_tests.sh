#!/usr/bin/env bash
# Runs the ATAK plugins' plain-JVM unit tests WITHOUT the licensed ATAK SDK (C-14, #7).
#
# The full Gradle build (`gradlew testCivDebugUnitTest`) needs the ATAK CIV SDK, which a
# public runner can never have. The classes these tests cover (DisplayConfig, AutoSymbology,
# LayerFilter, ArcGISLayer, ArcGISRestClient) only touch android.graphics.Color and android.util.Log from Android, so this
# compiles them with the small stubs in ATAK-shared/src/jvmStubs plus pinned JUnit and
# org.json jars (the same versions as app/build.gradle's testImplementation lines), then runs
# every test class under ATAK-shared/src/test.
#
# If a test starts needing another production class, add it to SOURCES below. If that class
# needs more of Android or the SDK, keep it out: Gradle still runs it on an SDK machine.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP="$ROOT/ATAK-shared/src"
MAIN="$APP/main/java/com/atakmap/android/featurelink"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

MAVEN="https://repo1.maven.org/maven2"
# path|sha256 — pinned so an unattested dependency can't slip in (C-35).
JARS=(
  "junit/junit/4.13.2/junit-4.13.2.jar|8e495b634469d64fb8acfa3495a065cbacc8a0fff55ce1e31007be4c16dc57d3"
  "org/hamcrest/hamcrest-core/1.3/hamcrest-core-1.3.jar|66fdef91e9739348df7a096aa384a5685f4e875584cce89386a7a47251c4d8e9"
  "org/json/json/20261213/json-20261213.jar|a7c05b8479650a14f0cd84efc117682b942d911306960c078f4c4d2cfec31a5c"
)
CP=""
for entry in "${JARS[@]}"; do
  path="${entry%%|*}"; sum="${entry##*|}"; jar="$WORK/$(basename "$path")"
  curl -sSfL --retry 3 -o "$jar" "$MAVEN/$path"
  echo "$sum  $jar" | sha256sum -c --quiet -
  CP="$CP:$jar"
done
CP="${CP#:}"

SOURCES=(
  "$MAIN/DisplayConfig.java"
  "$MAIN/LayerDrawing.java"
  "$MAIN/UpdateCheck.java"
  "$MAIN/arcgis/AutoSymbology.java"
  "$MAIN/arcgis/LayerFilter.java"
  "$MAIN/arcgis/ArcGISLayer.java"
  "$MAIN/arcgis/ArcGISRestClient.java"
  "$MAIN/arcgis/TokenHostPolicy.java"
)
mapfile -t STUBS < <(find "$APP/jvmStubs/java" -name '*.java' | sort)
mapfile -t TESTS < <(find "$APP/test/java" -name '*Test.java' | sort)

mkdir -p "$WORK/classes"
javac -nowarn -encoding UTF-8 --release 17 -d "$WORK/classes" -cp "$CP" \
  "${STUBS[@]}" "${SOURCES[@]}" "${TESTS[@]}"

CLASSES=()
for t in "${TESTS[@]}"; do
  rel="${t#"$APP/test/java/"}"; rel="${rel%.java}"; CLASSES+=("${rel//\//.}")
done
echo "Running: ${CLASSES[*]}"
java -cp "$WORK/classes:$CP" org.junit.runner.JUnitCore "${CLASSES[@]}"
