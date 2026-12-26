#!/bin/bash
# Making sure a quitting app is really gone before it is replaced. Sourced by swap-mac.sh.
#
# Lantern once froze half way through quitting: the swap put the new version in place around it and said "done", `open`
# only brought the frozen one forward, and nothing answered the phone until it was killed by hand.

# The pid of the app whose binary is $1: launchd's child with no arguments (its helpers and claude children carry the same path).
app_pid() {
  ps -axo pid=,ppid=,command= | awk -v app="$1" '$2==1 && $3==app && NF==3 {print $1; exit}'
}

# Waits up to $2 seconds for process $1 to go. Fails if it is still there. (A zombie is gone: it only waits to be reaped.)
wait_gone() {
  local i state
  for ((i = 0; i <= $2; i++)); do
    state=$(ps -o stat= -p "$1" 2>/dev/null)
    case "$state" in "" | Z*) return 0 ;; esac
    [ "$i" -lt "$2" ] && sleep 1
  done
  return 1
}

# Waits up to $2 seconds for process $1, which was asked to quit; one that is frozen is then ended, with the processes it
# had started (the chats' claudes: left running, each would go on beside the one its restored chat starts). $3: how long
# each signal gets. Fails, having said so, if it still won't go.
end_app() {
  local pid="$1" grace="${3:-10}" children
  wait_gone "$pid" "$2" && return 0
  echo "Lantern ($pid) hadn't quit after $2 seconds: ending it"
  # Not this script: the Ship card starts the swap as a child of the app.
  children=$(pgrep -P "$pid" | grep -vx "$$")
  kill -TERM "$pid" 2>/dev/null
  if ! wait_gone "$pid" "$grace"; then
    kill -KILL "$pid" 2>/dev/null
    wait_gone "$pid" "$grace" || { echo "Lantern ($pid) can't be ended: nothing was replaced"; return 1; }
  fi
  # shellcheck disable=SC2086 # one pid per word
  [ -z "$children" ] || kill -TERM $children 2>/dev/null
  return 0
}
