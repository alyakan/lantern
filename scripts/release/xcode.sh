#!/bin/bash
# Sourced by the phone release scripts: points DEVELOPER_DIR at an Xcode of at least XCODE_MIN (Aly's rule for every personal
# project's mobile release: Xcode 27.2 or later). The Mac's default (xcode-select) may be older, so it is never relied on. An
# explicit DEVELOPER_DIR is kept if it is new enough; otherwise the newest /Applications/Xcode*.app that qualifies is used.
XCODE_MIN="${XCODE_MIN:-27.2}"

xcode_version() { /usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$1/Contents/Info.plist" 2>/dev/null; }
# True when version $1 is at least $2.
version_at_least() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }

pick_xcode() {
  if [ -n "$DEVELOPER_DIR" ]; then
    local app="${DEVELOPER_DIR%/Contents/Developer}"
    local v; v="$(xcode_version "$app")"
    if [ -n "$v" ] && version_at_least "$v" "$XCODE_MIN"; then echo "$app"; return 0; fi
  fi
  local best="" best_v=""
  for app in /Applications/Xcode*.app; do
    local v; v="$(xcode_version "$app")"
    [ -n "$v" ] || continue
    version_at_least "$v" "$XCODE_MIN" || continue
    if [ -z "$best_v" ] || version_at_least "$v" "$best_v"; then best="$app" best_v="$v"; fi
  done
  [ -n "$best" ] && echo "$best"
}

XCODE_APP="$(pick_xcode)"
if [ -z "$XCODE_APP" ]; then
  echo "No Xcode $XCODE_MIN or later in /Applications: install one before a phone release."
  exit 1
fi
export DEVELOPER_DIR="$XCODE_APP/Contents/Developer"
echo "Xcode $(xcode_version "$XCODE_APP") ($XCODE_APP)"
