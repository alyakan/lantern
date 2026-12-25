#!/bin/bash
# Downloads the release's dmg (draft or published), copies the app out, and checks its signature and notarization.
# Does not touch /Applications. usage: stage-mac.sh 0.1.66  ->  /tmp/lantern-install-0.1.66/Lantern.app
set -e
V="$1"
[ -n "$V" ] || { echo "usage: stage-mac.sh <version>"; exit 1; }
DL=/tmp/lantern-dl-$V
MNT=/tmp/lantern-mount-$V
OUT=/tmp/lantern-install-$V
rm -rf "$DL" "$OUT" "$MNT"
mkdir -p "$DL" "$OUT" "$MNT"
gh release download "v$V" --repo alyakan/lantern --pattern "*aarch64.dmg" --dir "$DL"
DMG=$(ls "$DL"/*.dmg)
# The ticket is stapled to the dmg, not the app inside it (release.yml staples the dmg), so validate it before attaching.
# Not piped into tail: a failed validate must fail this script, or an unnotarized dmg would be swapped in.
xcrun stapler validate "$DMG" > "$DL/stapler.txt" 2>&1 || { cat "$DL/stapler.txt"; echo "stapler: the dmg's ticket is not valid"; exit 1; }
tail -1 "$DL/stapler.txt"
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MNT" >/dev/null
trap 'hdiutil detach "$MNT" >/dev/null 2>&1 || true' EXIT
ditto "$MNT/Lantern.app" "$OUT/Lantern.app"
echo "version: $(defaults read "$OUT/Lantern.app/Contents/Info" CFBundleShortVersionString)"
if ! codesign --verify --deep --strict "$OUT/Lantern.app"; then echo "codesign: the signature is not valid"; exit 1; fi
echo "codesign: ok"
codesign -dv "$OUT/Lantern.app" > "$DL/codesign.txt" 2>&1
grep -E "Authority=Developer ID Application|TeamIdentifier" "$DL/codesign.txt"
if ! grep -qx 'TeamIdentifier=2NT5QR24SX' "$DL/codesign.txt"; then echo "codesign: unexpected TeamIdentifier"; exit 1; fi
if spctl --assess --type execute -vv "$OUT/Lantern.app" > "$DL/spctl.txt" 2>&1; then
  spctl_rc=0
else
  spctl_rc=$?
fi
cat "$DL/spctl.txt"
if [ "$spctl_rc" -ne 0 ]; then echo "spctl: the app is not notarized (spctl exited $spctl_rc)"; exit 1; fi
if ! grep -q "source=Notarized Developer ID" "$DL/spctl.txt"; then echo "spctl: the app is not notarized (no source=Notarized Developer ID line)"; exit 1; fi
