#!/bin/bash
# Sourced by testflight.sh: puts a commit into the worktree the phone build is made in.
#
# The worktree is kept between builds (the build caches live in it), so what an earlier hand run, an editor or a tool left in it would
# otherwise be built and uploaded with the commit: a changed Fastfile (a tracked file the checkout keeps), a fastlane/.env or any other
# ignored file. With $4 = 1 (a build of a commit the person confirmed) the worktree is first put back exactly to that commit: reset to it,
# and everything git doesn't track or ignores removed from it (`git clean -ffdx`, twice -f so a nested git repository goes too), and it is refused unless nothing is left after that.
# With $4 = 0 (a hand run with no commit) it is as it always was: the commit is checked out and nothing is removed.
#
# Only this worktree is ever cleaned: it has to be a checkout of its own that belongs to the same repository as $1, and not $1 itself.
# usage: worktree_prepare <repo> <worktree> <commit-ish> <0|1>
worktree_prepare() {
  local repo="$1" wt="$2" target="$3" clean="$4"
  if [ "$clean" != 1 ]; then
    if [ -d "$wt" ]; then
      git -C "$wt" checkout --detach "$target" --quiet || return 1
    else
      git -C "$repo" worktree add --detach "$wt" "$target" || return 1
    fi
    return 0
  fi
  if [ ! -d "$wt" ]; then
    git -C "$repo" worktree add --detach "$wt" "$target" || return 1
  fi
  local real top mine theirs
  real=$(cd "$wt" 2>/dev/null && pwd -P) || { echo "The build worktree $wt isn't a folder."; return 1; }
  top=$(git -C "$wt" rev-parse --show-toplevel 2>/dev/null) && top=$(cd "$top" && pwd -P)
  mine=$(cd "$repo" && pwd -P)
  # Its own top level (not a folder inside some other checkout), not the project's own checkout, and the same repository.
  if [ "$top" != "$real" ] || [ "$real" = "$mine" ]; then
    echo "The build worktree $wt isn't a checkout of its own, so it isn't cleaned and nothing was built."
    return 1
  fi
  mine=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  theirs=$(git -C "$wt" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  if [ -z "$mine" ] || [ "$(cd "$mine" && pwd -P)" != "$(cd "$theirs" 2>/dev/null && pwd -P)" ]; then
    echo "The build worktree $wt belongs to another repository, so it isn't cleaned and nothing was built."
    return 1
  fi
  git -C "$wt" checkout --detach --force "$target" --quiet || return 1
  git -C "$wt" reset --hard --quiet || return 1
  # -ff: a single -f leaves a nested git repository alone (SwiftPM's .build/checkouts, a cloned source package), and the check below
  # would then refuse every later build.
  git -C "$wt" clean -ffdxq || return 1
  if [ -n "$(git -C "$wt" status --porcelain --ignored --untracked-files=all)" ]; then
    echo "The build worktree $wt still has files that aren't the commit's after cleaning it, so nothing was built."
    return 1
  fi
}
