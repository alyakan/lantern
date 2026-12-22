#!/bin/bash
# The release lock, for the scripts that change a release (testflight.sh, testflight-compliance.sh, swap-mac.sh): source this and
# call `release_lock_take "what this is doing"`. Only one release runs at a time in a repository, whether it was started by the
# Ship card, by another window, or by a chat running these scripts by hand: the second one is refused here, before it does anything.
#
# The lock is one file in the repository's git directory (shared by every worktree of it): lantern-release.lock, lines of key=value
# (token, pid, what, since). The Ship card (src-tauri/src/ship/lock.rs) and scripts/release/lock.mjs read and write the same file
# in the same way. A lock whose process is gone, or that is over six hours old, is taken over.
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
  local what="${1:-a release script}" token tmp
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
  while [ "$tries" -lt 2 ]; do
    if ln "$tmp" "$_LOCK_PATH" 2>/dev/null; then
      rm -f "$tmp"
      _LOCK_MINE="$token"
      trap release_lock_drop EXIT
      return 0
    fi
    if ! _lock_stale && [ -n "$(_lock_get token)" ]; then
      rm -f "$tmp"
      echo "Another release is running: $(_lock_get what). Wait for it to finish, or stop it from the Ship card."
      exit 1
    fi
    rm -f "$_LOCK_PATH"
    tries=$((tries + 1))
  done
  rm -f "$tmp"
  echo "release lock: could not take the lock"
  exit 1
}
