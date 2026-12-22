#!/bin/bash
# Waits (up to ~30 min) for the release workflow run of tag v$1 to finish, then prints its result and the draft release.
# usage: wait-release.sh 0.1.66
V="$1"
[ -n "$V" ] || { echo "usage: wait-release.sh <version>"; exit 1; }
REPO=alyakan/lantern
run=""
for i in $(seq 1 30); do
  run=$(gh run list --repo "$REPO" --workflow release.yml --json databaseId,headBranch --jq ".[] | select(.headBranch==\"v$V\") | .databaseId" | head -1)
  [ -n "$run" ] && break
  sleep 10
done
[ -n "$run" ] || { echo "no release run for v$V"; exit 1; }
for i in $(seq 1 180); do
  s=$(gh run view "$run" --repo "$REPO" --json status,conclusion --jq '"\(.status) \(.conclusion)"')
  case "$s" in completed*) break;; esac
  sleep 10
done
echo "run $run: $s"
# Only a run that finished and succeeded is a success: a run still going after the wait, or a failed one, fails this script.
case "$s" in "completed success") ;; *) echo "the release run did not succeed"; exit 1 ;; esac
# A run of a tag whose release was already published skips every job and still ends "success": that is not a build. Only a run whose
# release job itself succeeded made (or finished) the release.
job=$(gh run view "$run" --repo "$REPO" --json jobs --jq '[.jobs[] | select(.name=="release") | .conclusion] | first // "none"' 2>/dev/null)
case "$job" in success) ;; *) echo "the release run skipped the build (its release job: ${job:-unknown}): that release was already published, or nothing was built"; exit 1 ;; esac
gh release view "v$V" --repo "$REPO" --json isDraft,name,url,assets --jq '"draft=\(.isDraft) \(.name) \(.url)\n" + ([.assets[].name] | join("\n"))' 2>&1
