#!/bin/bash
# Builds a signed REELBOX.ipa on your Mac. Optional: TEAM_ID=XXXXXXXXXX bash build-ipa.sh
set -euo pipefail
cd "$(dirname "$0")"

xcodebuild -version >/dev/null 2>&1 || { echo "Install Xcode, open it once, then run: sudo xcode-select -s /Applications/Xcode.app"; exit 1; }

# Find your Team ID: from the signing certificate, else from Xcode's signed-in account, else ask.
TEAM_ID="${TEAM_ID:-$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null | sed -nE 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/p' || true)}"
if [ -z "$TEAM_ID" ]; then
  TEAM_ID="$(defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier 2>/dev/null | sed -nE 's/.*teamID = "?([A-Z0-9]{10})"?;.*/\1/p' | head -1 || true)"
fi
if [ -z "$TEAM_ID" ]; then
  read -r -p "Team ID (developer.apple.com > Account > Membership details): " TEAM_ID
fi
echo "Using team $TEAM_ID"

rm -rf build
mkdir -p build
cat > build/export.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>debugging</string>
<key>teamID</key><string>$TEAM_ID</string>
<key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST

run() { # keep the output short; show the errors if a step fails
  local log="build/$1.log"; shift
  "$@" >"$log" 2>&1 || { grep -E "error:|rror " "$log" | sort -u | head -20; echo "Failed. Full log: $PWD/$log"; exit 1; }
}

echo "Building (a few minutes)..."
run archive xcodebuild -project REELBOX.xcodeproj -scheme REELBOX -configuration Release \
  -destination "generic/platform=iOS" -archivePath build/REELBOX.xcarchive \
  DEVELOPMENT_TEAM="$TEAM_ID" -allowProvisioningUpdates archive
echo "Exporting the .ipa..."
run export xcodebuild -exportArchive -archivePath build/REELBOX.xcarchive \
  -exportOptionsPlist build/export.plist -exportPath build -allowProvisioningUpdates

echo "Done: $PWD/build/REELBOX.ipa"
open build || true
