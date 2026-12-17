#!/bin/sh
# Build Suppergood's iOS shell (ios/) and put it on a device or simulator.
# Stamped from ~/code/tools/ios-shell (edit the template there, then re-stamp).
#
#   sh scripts/ios.sh phone          build, sign and install on Matt's iPhone Duo over Wi-Fi
#   sh scripts/ios.sh sim            build for the "Duo Lab" simulator, served from the live site
#   sh scripts/ios.sh sim local      the same, but loading http://localhost:4173 (a served build)
#   sh scripts/ios.sh sim live /route    a third word is a route to open
#
# The shell only loads https://suppergood.com, so this is needed ONLY when something
# under ios/ changes; web deploys reach the installed app on their own.
# Never run `npx cap sync`: it repoints the Capacitor package at GitHub, and
# Xcode's checkout of that hangs on this Mac.
set -eu
cd "$(dirname "$0")/../ios/App"
export DEVELOPER_DIR="$HOME/code/Xcode.app/Contents/Developer"
PHONE="00008160-000E0D5A3E28000A"
SIM="B97D360B-99F5-4FCC-AEE3-7F79B46D7C45"
ID="com.mattgrosso.mealhat"
[ -d "$HOME/code/tools/ios-shell/vendor/capacitor-swift-pm/Capacitor.xcframework" ] || sh "$HOME/code/tools/ios-shell/fetch-capacitor.sh"

case "${1:-phone}" in
  phone)
    . "$HOME/.appstoreconnect/config"
    xcodebuild -project App.xcodeproj -scheme App -configuration Debug \
      -destination "id=$PHONE" -derivedDataPath build \
      -allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH" \
      -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" \
      build > build.log 2>&1 || { tail -30 build.log; exit 1; }
    xcrun devicectl device install app --device "$PHONE" build/Build/Products/Debug-iphoneos/App.app
    ;;
  sim)
    xcodebuild -project App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator \
      -destination "id=$SIM" -derivedDataPath build-sim build > sim.log 2>&1 || { tail -30 sim.log; exit 1; }
    APP=build-sim/Build/Products/Debug-iphonesimulator/App.app
    if [ "${2:-}" = local ]; then
      python3 - "$APP/capacitor.config.json" <<'PY'
import json, sys
p = sys.argv[1]; c = json.load(open(p))
c['server'] = {'url': 'http://localhost:4173', 'cleartext': True, 'allowNavigation': ['localhost']}
c['ios']['limitsNavigationsToAppBoundDomains'] = False
json.dump(c, open(p, 'w'))
PY
    fi
    xcrun simctl terminate "$SIM" "$ID" 2>/dev/null || true
    xcrun simctl install "$SIM" "$APP"
    if [ -n "${3:-}" ]; then xcrun simctl launch "$SIM" "$ID" --open "$3"; else xcrun simctl launch "$SIM" "$ID"; fi
    ;;
  *) echo "usage: sh scripts/ios.sh phone | sim [local|live] [route]"; exit 1 ;;
esac
