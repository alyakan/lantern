#!/bin/bash
# Builds the native phone app (apple/) from origin/main (or the commit it is given) with Xcode 27.2 or later (xcode.sh) and uploads it to TestFlight
# (fastlane `ios beta`, apple/fastlane), in its own worktree so nothing in progress is built by accident. Run in the
# background; needs the user's typed go-ahead first.
# LANTERN_NOTES may name a file of bullets for What to Test, in place of the changes since the last build.
# The lane tags the build locally (mobile-build-0.1.0-N): push the tag after (needs approval), once the compliance step is done.
# $1 (optional): the build number the run planned; the script fails if the lane made another.
# $2 (optional): the commit the person confirmed (40 hex digits). Built exactly: not whatever origin/main has become since, which in
# a run that waits for the Mac's draft first can be an hour later. Without it, the newest origin/main (the manual way).
# With a commit the build worktree is reset to it and cleaned of everything else (ignored files too) before the build; without one it is
# left as it is, as it always was.
# No git here runs the repository's own fsmonitor or hooks (the same settings Lantern gives the git it starts; see ship/gitsafe.rs).
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=false GIT_CONFIG_KEY_1=core.hooksPath GIT_CONFIG_VALUE_1=/dev/null
EXPECT_BUILD="$1"
SHA="$2"
LOG="${LANTERN_TESTFLIGHT_LOG:-/tmp/lantern-testflight.log}"
case "$EXPECT_BUILD" in ''|*[!0-9]*) [ -z "$EXPECT_BUILD" ] || { echo "usage: testflight.sh [build [commit]]"; exit 1; } ;; esac
if [ -n "$SHA" ]; then
  { [ "${#SHA}" -eq 40 ] && [ -z "$(printf %s "$SHA" | tr -d '0-9a-f')" ] && [ -n "$EXPECT_BUILD" ]; } || { echo "usage: testflight.sh [build [commit]]"; exit 1; }
fi
# One release at a time: refused here if the Ship card (or another script) is running one. See lock.sh.
source "$(dirname "$0")/lock.sh"
release_lock_take "uploading a TestFlight build"
source "$(dirname "$0")/asc.sh"
# Xcode 27.2 or later (Aly's rule for mobile releases); the Mac's default Xcode may be older.
source "$(dirname "$0")/xcode.sh"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
WT="$(dirname "$REPO")/lantern-wt/testflight"
git -C "$REPO" fetch origin --tags --quiet
TARGET=origin/main
if [ -n "$SHA" ]; then
  git -C "$REPO" cat-file -e "$SHA^{commit}" 2>/dev/null || { echo "The commit $SHA isn't here. Fetch and look at the card again."; exit 1; }
  git -C "$REPO" merge-base --is-ancestor "$SHA" origin/main || { echo "The commit $SHA is no longer on origin/main. Look at the card again."; exit 1; }
  TARGET="$SHA"
fi
# With a commit (the Ship card's run) the worktree is put back exactly to it first, with anything else in it removed: see worktree.sh.
CLEAN=0
[ -n "$SHA" ] && CLEAN=1
source "$(dirname "$0")/worktree.sh"
worktree_prepare "$REPO" "$WT" "$TARGET" "$CLEAN" || exit 1
if [ -n "$SHA" ] && [ "$(git -C "$WT" rev-parse HEAD)" != "$SHA" ]; then
  echo "The worktree is not at $SHA, so nothing was built."
  exit 1
fi
export LANG=en_US.UTF-8 FASTLANE_SKIP_UPDATE_CHECK=1 FASTLANE_OPT_OUT_USAGE=1
cd "$WT/apple" || exit 1
git -C .. log --oneline -1
echo "DEVELOPER_DIR=$DEVELOPER_DIR" > "$LOG"
fastlane ios beta >> "$LOG" 2>&1
RC=$?
echo "exit: $RC" >> "$LOG"
grep -E "Build [0-9]+ of|Uploaded build|error|Error|exit:" "$LOG" | tail -8 | cut -c1-220
# A failed upload fails this script: Ship stops the run here instead of waiting for a build that never arrives.
if [ "$RC" -ne 0 ]; then
  echo "fastlane failed (exit $RC). The log is $LOG"
  exit "$RC"
fi
# The lane picks the build number itself. If a run planned another one (someone uploaded in between), stop: the steps after this one
# are for the planned number.
if [ -n "$EXPECT_BUILD" ]; then
  git -C "$REPO" rev-parse -q --verify "refs/tags/mobile-build-0.1.0-$EXPECT_BUILD" >/dev/null || {
    echo "The lane did not make build $EXPECT_BUILD (no tag mobile-build-0.1.0-$EXPECT_BUILD). Someone else may have uploaded first: look at testflight-latest.sh."
    exit 1
  }
fi
