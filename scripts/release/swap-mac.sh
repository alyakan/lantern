#!/bin/bash
# Quits Lantern, replaces /Applications/Lantern.app with the staged copy (see stage-mac.sh), marks the next launch so the open
# chats come back, and opens it. It quits the app that is running the session that started it: run it DETACHED
# (nohup bash scripts/release/swap-mac.sh 0.1.66 >/dev/null 2>&1 &), then read /tmp/lantern-swap-<version>.log.
V="$1"
[ -n "$V" ] || { echo "usage: swap-mac.sh <version>"; exit 1; }
# One release at a time. The Ship card starts this detached with the lock already handed to it (see lock.sh).
source "$(dirname "$0")/lock.sh"
source "$(dirname "$0")/end-app.sh"
release_lock_take "swapping in Lantern $V"
STAGED=/tmp/lantern-install-$V/Lantern.app
[ -d "$STAGED" ] || { echo "stage it first: stage-mac.sh $V"; exit 1; }
LOG=/tmp/lantern-swap-$V.log
exec > "$LOG" 2>&1
sleep 3
APP=/Applications/Lantern.app/Contents/MacOS/lantern
OLD_PID=$(app_pid "$APP")
if [ -n "$OLD_PID" ]; then
  # In the background: osascript waits for the app's answer, which a frozen one never gives.
  osascript -e 'tell application "Lantern" to quit' &
  # Longer than Lantern gives itself to quit (GIVE_UP in quit.rs).
  end_app "$OLD_PID" 40 || exit 1
fi
sleep 2
rm -rf /Applications/Lantern.app.old
mv /Applications/Lantern.app /Applications/Lantern.app.old || exit 1
ditto "$STAGED" /Applications/Lantern.app || { mv /Applications/Lantern.app.old /Applications/Lantern.app; exit 1; }
xattr -dr com.apple.quarantine /Applications/Lantern.app
# Read once by the new app at launch (ignored if older than 10 minutes): without it a script swap loses the open chats (0.1.59+).
touch "$HOME/Library/Application Support/io.github.alyakan.lantern/restore-on-launch"
# Opened by Finder, as if the user double-clicked it: the app gets Finder's environment, not the one this script inherited
# from the Claude Code chat that ran it (`open` hands the app our environment: CLAUDE_*, nvm, npm). A chat's CLAUDE_CONFIG_DIR
# would put every chat on the default login onto that chat's account. The unset is a second guard. The release lock's variables go
# too (lock.sh): the new app, started by `open -a` as the fallback, would otherwise carry the old run's lock token and pass for it.
release_env_clean
osascript -e 'tell application "Finder" to open POSIX file "/Applications/Lantern.app"' || open -a /Applications/Lantern.app
sleep 5
defaults read /Applications/Lantern.app/Contents/Info CFBundleShortVersionString
for i in $(seq 1 30); do
  APP_PID=$(app_pid "$APP")
  [ -n "$APP_PID" ] && break
  sleep 1
done
[ -n "$APP_PID" ] || { echo "Lantern $V is in place but did not open"; exit 1; }
echo "CLAUDE vars in app env: $(ps eww -o command= -p "$APP_PID" | tr ' ' '\n' | grep -c '^CLAUDE')"
rm -rf /Applications/Lantern.app.old
echo done
