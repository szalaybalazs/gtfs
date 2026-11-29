#!/bin/sh
# release.sh build   → signed APK stamped with a build number (the UTC time)
# release.sh upload  → publishes that APK with its number, which the app's update check compares
set -eu
cd "$(dirname "$0")/.."
APK=android/app/build/outputs/apk/release/app-release.apk
NUMBER="$APK.build"
case "${1:-}" in
  build)
    BUILD=$(date -u +%Y%m%d%H%M)
    export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
    export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
    rm -f "$NUMBER"
    # Gradle doesn't see environment variables: without --rerun it would keep the old bundle and number
    (cd android && EXPO_PUBLIC_BUILD="$BUILD" EXPO_PUBLIC_APK_PASSWORD="$(cat ~/.budapestgone/apk-password.txt)" NODE_ENV=production \
      ./gradlew app:createBundleReleaseJsAndAssets --rerun app:assembleRelease)
    echo "$BUILD" > "$NUMBER"
    echo "Built $APK, build $BUILD"
    ;;
  upload)
    BUILD=$(cat "$NUMBER")
    AWS_PROFILE=akos aws s3 cp "$APK" s3://gtfs-production-gtfsbucket-dooukozw/apk/budapestgone.apk \
      --content-type application/vnd.android.package-archive --metadata "build=$BUILD"
    echo "Uploaded build $BUILD"
    ;;
  *) echo "usage: release.sh build|upload" >&2; exit 1 ;;
esac
