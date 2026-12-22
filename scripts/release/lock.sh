#!/bin/bash
# The release lock, for the scripts that change a release (testflight.sh, testflight-compliance.sh, swap-mac.sh): source this and
# call `release_lock_take "what this is doing"`. Only one release runs at a time in a repository, whether it was started by the
# Ship card, by another window, or by a chat running these scripts by hand: the second one is refused here, before it does anything.
#
# The lock is one file in the repository's git directory (shared by every worktree of it): lantern-release.lock, lines of key=value
# (token, pid, what, since). The Ship card (src-tauri/src/ship/lock.rs) and scripts/release/lock.mjs read and write the same file
# in the same way. A lock whose process is gone, or that is over six hours old, is taken over (by one taker only: see _lock_takeover).
#
# A script the Ship card runs is given the lock's token in LANTERN_RELEASE_LOCK and passes. The one it starts detached (the swap,
# which quits the app that held the lock) is also given LANTERN_RELEASE_HANDOFF=1: it makes the lock its own (its pid) and lets
# go of it when it ends.

# No git started from a release script runs the repository's own fsmonitor or hooks (what Lantern gives the git it starts: ship/gitsafe.rs).
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=false GIT_CONFIG_KEY_1=core.hooksPath GIT_CONFIG_VALUE_1=/dev/null
LOCK_FILE_NAME=lantern-release.lock
LOCK_MAX_AGE=${LANTERN_RELEASE_LOCK_MAX_AGE:-21600}
_LOCK_PATH=""
_LOCK_MINE=""

_lock_get() { # key
  sed -n "s/^$1=//p" "$_LOCK_PATH" 2>/dev/null | head -1
}

_lock_alive() { # pid
  [ -n "$1" ] && [ "$1" -gt 1 ] 2>/dev/null && kill -0 "$1" 2>/dev/null
}

_lock_stale() {
  local pid since now
  pid=$(_lock_get pid)
  since=$(_lock_get since)
  now=$(date +%s)
  _lock_alive "$pid" || return 0
  [ -n "$since" ] && [ $((now - since)) -gt "$LOCK_MAX_AGE" ] && return 0
  return 1
}

_lock_write() { # file token pid what since
  printf 'token=%s\npid=%s\nwhat=%s\nsince=%s\n' "$2" "$3" "$4" "$5" > "$1"
}

# Who a file is, for "is it still the one I looked at": prints token:pid:since of a lock (a hand-off rewrites a lock with the same token
# and another pid, which is not the file that was read as stale); `?` and a checksum of what it says for a file that isn't one. Returns 1
# when there is no file.
_lock_identity() { # file
  local f="$1" tok pid since sum
  [ -e "$f" ] || return 1
  tok=$(sed -n 's/^token=//p' "$f" 2>/dev/null | head -1)
  pid=$(sed -n 's/^pid=//p' "$f" 2>/dev/null | head -1)
  since=$(sed -n 's/^since=//p' "$f" 2>/dev/null | head -1)
  if [ -n "$tok" ] && [ -n "$pid" ]; then
    echo "$tok:$pid:${since:-0}"
  else
    sum=$(cksum < "$f" 2>/dev/null | tr -d ' ') || return 1
    [ -n "$sum" ] || return 1
    echo "?$sum"
  fi
}

# Moves a file away and deletes it, only if it is the file that was looked at (`seen`, from _lock_identity). Anything else (a new file
# made between the look and the move) is linked back as it was. Returns 0 when the file looked at was removed.
_lock_remove_if_same() { # file seen
  local f="$1" seen="$2" moved="$1.stale.$$.$RANDOM" same=1 id
  mv "$f" "$moved" 2>/dev/null || return 1
  id=$(_lock_identity "$moved")
  if [ "$id" = "$seen" ]; then same=0; else ln "$moved" "$f" 2>/dev/null; fi
  rm -f "$moved"
  return $same
}

# Takes a stale lock out of the way, for one taker at a time. `seen` is the identity of the file read as stale: a file that exists, and
# is a dead holder's lock or isn't a lock at all. A lock that is missing is never taken over: the caller links its own again (a taker
# that moved a file away on the strength of having read none could move a live lock that was linked since).
#
# Two takers that both read the same stale lock must not both remove it: the first would link its own lock and the second would then
# delete that one, and both would hold the lock. So taking over is done under a second lock of its own, `lantern-release.lock.takeover`,
# made by linking a file written for it alone (whole or not at all, one taker gets it; its time is when it was made). Whoever holds it
# looks at the lock once more and leaves it alone unless it is still the file read as stale, then moves it away (atomic) and checks it was
# that one. A takeover lock left by a taker that died (its process gone, or a minute old) is cleared by the same rule. Returns 0 when it
# took its turn (the caller tries to link again), 1 when another taker is at it (wait). Same as lock.mjs and src-tauri/src/ship/lock.rs.
_lock_takeover() { # seen
  local seen="$1" mutex="$_LOCK_PATH.takeover" mine fresh id mpid msince dead
  mine=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
  fresh="$_LOCK_PATH.takeover-new.$$.${mine:0:8}"
  _lock_write "$fresh" "$mine" "$$" "taking over a release lock" "$(date +%s)"
  if ! ln "$fresh" "$mutex" 2>/dev/null; then
    rm -f "$fresh"
    if id=$(_lock_identity "$mutex"); then
      mpid=$(sed -n 's/^pid=//p' "$mutex" 2>/dev/null | head -1)
      msince=$(sed -n 's/^since=//p' "$mutex" 2>/dev/null | head -1)
      dead=1
      if [ -n "$mpid" ]; then
        _lock_alive "$mpid" || dead=0
        if [ -n "$msince" ] && [ $(($(date +%s) - msince)) -gt 60 ] 2>/dev/null; then dead=0; fi
      elif [ -n "$(find "$mutex" -mmin +1 2>/dev/null)" ]; then
        dead=0
      fi
      if [ "$dead" = 0 ]; then _lock_remove_if_same "$mutex" "$id"; fi
    fi
    return 1
  fi
  rm -f "$fresh"
  # Our turn: look again. Another taker may have finished its own turn first, and the file is its live lock now.
  if [ "$(_lock_identity "$_LOCK_PATH")" = "$seen" ]; then _lock_remove_if_same "$_LOCK_PATH" "$seen"; fi
  if [ "$(sed -n 's/^token=//p' "$mutex" 2>/dev/null | head -1)" = "$mine" ]; then rm -f "$mutex"; fi
  return 0
}

# Takes out of this script's environment what the app it starts must not inherit: the chat's CLAUDE_* variables, and the release lock's
# (LANTERN_RELEASE_LOCK, LANTERN_RELEASE_HANDOFF), which would make the new app pass for the run that holds the lock.
release_env_clean() {
  local v
  for v in $(compgen -e | grep -E '^(CLAUDE|LANTERN_RELEASE)'); do unset "$v"; done
}

release_lock_path() {
  local dir
  dir=$(git -C "${1:-.}" rev-parse --git-common-dir 2>/dev/null) || return 1
  case "$dir" in /*) ;; *) dir="${1:-.}/$dir" ;; esac
  echo "$dir/$LOCK_FILE_NAME"
}

release_lock_drop() {
  if [ -n "$_LOCK_MINE" ] && [ "$(_lock_get token)" = "$_LOCK_MINE" ]; then
    rm -f "$_LOCK_PATH"
  fi
}

# release_lock_take "what" [repo-dir]: takes the lock, or says who holds it and exits 1.
release_lock_take() {
  local what="${1:-a release script}" token tmp seen
  _LOCK_PATH=$(release_lock_path "${2:-$(dirname "${BASH_SOURCE[1]:-$0}")}") || { echo "release lock: not in a git repository"; exit 1; }
  if [ -n "$LANTERN_RELEASE_LOCK" ]; then
    # Started by a run that holds the lock: it must be this very lock.
    if [ "$(_lock_get token)" != "$LANTERN_RELEASE_LOCK" ]; then
      echo "release lock: the run that started this no longer holds the lock, so this stops."
      exit 1
    fi
    if [ "$LANTERN_RELEASE_HANDOFF" = "1" ]; then
      _lock_write "$_LOCK_PATH.adopt.$$" "$LANTERN_RELEASE_LOCK" "$$" "$(_lock_get what)" "$(_lock_get since)"
      mv -f "$_LOCK_PATH.adopt.$$" "$_LOCK_PATH"
      _LOCK_MINE="$LANTERN_RELEASE_LOCK"
      trap release_lock_drop EXIT
    fi
    return 0
  fi
  token=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
  tmp="$_LOCK_PATH.tmp.$$"
  _lock_write "$tmp" "$token" "$$" "$what" "$(date +%s)"
  local tries=0
  while [ "$tries" -lt 100 ]; do
    if ln "$tmp" "$_LOCK_PATH" 2>/dev/null; then
      rm -f "$tmp"
      _LOCK_MINE="$token"
      trap release_lock_drop EXIT
      return 0
    fi
    tries=$((tries + 1))
    # No file: it was released since the link failed. Nothing to take over: link again.
    seen=$(_lock_identity "$_LOCK_PATH") || continue
    if ! _lock_stale; then
      rm -f "$tmp"
      echo "Another release is running: $(_lock_get what). Wait for it to finish, or stop it from the Ship card."
      exit 1
    fi
    _lock_takeover "$seen" || sleep 0.02
  done
  rm -f "$tmp"
  echo "release lock: could not take the lock"
  exit 1
}
