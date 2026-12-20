#!/bin/sh
# Signs a locally built Noteforge.app. With the self-signed "Noteforge Local Signing" certificate in the login keychain the
# app keeps the same identity from build to build, so macOS keeps your "Always Allow" for its keychain item. Without it
# the app is signed ad hoc (every build looks like a new app and the keychain asks again).
# Usage: scripts/sign-local.sh /Applications/Noteforge.app
set -e
APP="${1:?usage: sign-local.sh path/to/Noteforge.app}"
HASH=$(security find-identity -p codesigning 2>/dev/null | awk '/Noteforge Local Signing/ {print $2; exit}')
if [ -n "$HASH" ]; then
  codesign --force --deep -s "$HASH" "$APP"
  echo "signed with Noteforge Local Signing"
else
  codesign --force --deep -s - "$APP"
  echo "signed ad hoc (no Noteforge Local Signing certificate found)"
fi
codesign -v "$APP"
