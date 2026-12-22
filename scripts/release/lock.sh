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

# Takes a stale lock out of the way, for one taker at a time. Two takers that both read the same stale lock must not both remove it:
# the first would link its own lock and the second would then delete that one, and both would hold the lock. So taking over is done
# under a second lock of its own, `lantern-release.lock.takeover`, that is made by linking (made whole or not at all, one taker gets
# it; one left by a taker that died is cleared after a minute). Whoever holds it moves the lock file to a name of its own (atomic) and
# reads its token again: the token it read as stale means it is the stale one, so it is deleted; any other means a live lock was just
# made, and it is put back. Returns 0 when it took its turn (the caller tries to link again), 1 when another taker is at it (wait).
_lock_takeover() { # seen tmp
  local seen="$1" tmp="$2" mutex="$_LOCK_PATH.takeover" moved="$_LOCK_PATH.stale.$$.$RANDOM" got
  if ! ln "$tmp" "$mutex" 2>/dev/null; then
    if [ -n "$(find "$mutex" -mmin +1 2>/dev/null)" ]; then rm -f "$mutex"; fi
    return 1
  fi
  # Our turn: look again. Another taker may have finished its own turn first, and the file is its live lock now: leave it alone.
  if [ "$(_lock_get token)" != "$seen" ]; then
    rm -f "$mutex"
    return 0
  fi
  if mv "$_LOCK_PATH" "$moved" 2>/dev/null; then
    got=$(sed -n 's/^token=//p' "$moved" 2>/dev/null | head -1)
    if [ "$got" != "$seen" ]; then ln "$moved" "$_LOCK_PATH" 2>/dev/null; fi
    rm -f "$moved"
  fi
  rm -f "$mutex"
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
    seen=$(_lock_get token)
    if ! _lock_stale && [ -n "$seen" ]; then
      rm -f "$tmp"
      echo "Another release is running: $(_lock_get what). Wait for it to finish, or stop it from the Ship card."
      exit 1
    fi
    _lock_takeover "$seen" "$tmp" || sleep 0.02
    tries=$((tries + 1))
  done
  rm -f "$tmp"
  echo "release lock: could not take the lock"
  exit 1
}
