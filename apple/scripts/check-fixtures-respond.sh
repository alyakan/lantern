#!/bin/zsh
# Opens the debug app's chat fixtures on a simulator (an iPad, above all) and fails if the app's main thread stops answering.
#
# A screen that hangs in layout shows a white screen and a spinning main thread; nothing in the unit tests renders a screen, so
# nothing else catches it. (On an iPad every chat once hung because the panel beside it was an `.inspector`.) The app, started
# with `-heartbeat`, stamps a file every half second from the main actor; a stamp older than a few seconds means it hung.
#
# usage: apple/scripts/check-fixtures-respond.sh <simulator udid> [seconds to watch each, default 12]
# Needs the Debug app installed on that simulator (xcodebuild ... -configuration Debug, then simctl install).
set -u
udid=${1:?usage: check-fixtures-respond.sh <simulator udid> [seconds]}
watch=${2:-12}
bundle=com.alyakan.lantern
failed=0

# fixture:at pairs: chats with a docked approval, a step stack, a coordinator's threads, and the panels beside a chat.
cases=(
  "home:"
  "chat:line-ask2"
  "chat:failedstep"
  "chat:threads-five"
  "chat:coordinator"
  "chat:panel"
  "approval:"
  "changes:"
  "files:"
)

for c in $cases; do
  fixture=${c%%:*}
  at=${c#*:}
  xcrun simctl terminate $udid $bundle >/dev/null 2>&1
  container="$(xcrun simctl get_app_container $udid $bundle data)"
  if [[ -z $container ]]; then
    echo "FAIL $c: the app isn't installed on $udid"
    failed=1
    continue
  fi
  file="$container/tmp/heartbeat"
  rm -f $file
  args=(-fixture $fixture -heartbeat)
  [[ -n $at ]] && args+=(-at $at)
  xcrun simctl launch $udid $bundle $args >/dev/null
  sleep $watch
  if [[ ! -f $file ]]; then
    echo "FAIL $c: no heartbeat at all (the main thread never got going)"
    failed=1
    continue
  fi
  age=$(( $(date +%s) - $(stat -f %m $file) ))
  if (( age > 3 )); then
    echo "FAIL $c: the main thread stopped answering ${age}s ago"
    failed=1
  else
    echo "ok   $c"
  fi
done

xcrun simctl terminate $udid $bundle >/dev/null 2>&1
exit $failed
