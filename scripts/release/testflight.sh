#!/bin/bash
# Builds the native phone app (apple/) from origin/main with Xcode 27.2 or later (xcode.sh) and uploads it to TestFlight
# (fastlane `ios beta`, apple/fastlane), in its own worktree so nothing in progress is built by accident. Run in the
# background; needs the user's typed go-ahead first.
# LANTERN_NOTES may name a file of bullets for What to Test, in place of the changes since the last build.
# The lane tags the build locally (mobile-build-0.1.0-N): push the tag after (needs approval), once the compliance step is done.
source "$(dirname "$0")/asc.sh"
# Xcode 27.2 or later (Aly's rule for mobile releases); the Mac's default Xcode may be older.
source "$(dirname "$0")/xcode.sh"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
WT="$(dirname "$REPO")/lantern-wt/testflight"
git -C "$REPO" fetch origin --tags --quiet
if [ -d "$WT" ]; then
  git -C "$WT" checkout --detach origin/main --quiet || exit 1
else
  git -C "$REPO" worktree add --detach "$WT" origin/main || exit 1
fi
export LANG=en_US.UTF-8 FASTLANE_SKIP_UPDATE_CHECK=1 FASTLANE_OPT_OUT_USAGE=1
cd "$WT/apple" || exit 1
git -C .. log --oneline -1
echo "DEVELOPER_DIR=$DEVELOPER_DIR" > /tmp/lantern-testflight.log
fastlane ios beta >> /tmp/lantern-testflight.log 2>&1
echo "exit: $?" >> /tmp/lantern-testflight.log
grep -E "Build [0-9]+ of|Uploaded build|error|Error|exit:" /tmp/lantern-testflight.log | tail -8 | cut -c1-220
