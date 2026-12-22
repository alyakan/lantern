#!/usr/bin/env node
// What CI and the Ship card both need to know about a Mac release's draft. Every command here is something a person (or
// Lantern's Ship card, from its checked-in recipe) can run by hand:
//
//   draft.mjs next-version              the version the next build is for: the newest one anyone holds (tags the remote has), plus one patch
//   draft.mjs version-for-tag v0.1.191  a tag build's version (refuses anything that isn't a plain vX.Y.Z)
//   draft.mjs tag-state v0.1.191        for a build a pushed tag started: `skip` when that release is already published (publishing
//                                       made the tag), `build` otherwise
//   draft.mjs tag-clear v0.1.191        refuses when a draft of that tag exists, or it has been published since the build was
//                                       started (a build over either would be wrong)
//   draft.mjs replace 0.1.191           deletes the older DRAFT of that version (never a published release)
//   draft.mjs check-manifest 0.1.191    the draft's latest.json says that version and points at that release's files
//   draft.mjs wait 0.1.191 <sha>        waits until the build of that commit has finished well and its draft is there
//   draft.mjs publish 0.1.191 [sha]     promotes the draft: makes the tag at the commit it was built from and publishes it
//   draft.mjs hold-back 0.1.191         rollback: marks the published release a prerelease, so GitHub's "latest" (what the
//                                       updater reads) goes back to the one before. It deletes nothing and never un-publishes.
//
// replace, publish and hold-back take the release lock (lock.mjs) like the shell scripts do: one release at a time. publish and
// replace also read the release again, by its id, right before they change it, and refuse if it is not what they checked.

// Nothing here builds anything. It reads git's tags and GitHub's releases through `gh` and prints what it found.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withReleaseLock } from "./lock.mjs";

const REPO = process.env.GITHUB_REPOSITORY || "alyakan/lantern";
const WORKFLOW = "release.yml";
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const SHA = /^[0-9a-f]{40}$/;

class Refusal extends Error {}
const refuse = (message) => {
  throw new Refusal(message);
};

/**
 * The version the next build is for. A tag or a published release (a prerelease too: a release marked bad still holds its
 * number, or the next build would reuse it) counts; a draft doesn't, since it is what gets replaced. Null when there is nothing
 * to count from, which is for a person to look at rather than for a script to guess.
 */
export function nextVersion({ tags = [], releases = [] }) {
  const held = [];
  const take = (name) => {
    const m = TAG.exec(name ?? "");
    if (m) held.push(m.slice(1).map(Number));
  };
  tags.forEach(take);
  releases.filter((r) => !r.draft).forEach((r) => take(r.tag));
  if (held.length === 0) return null;
  const newer = (x, y) => (x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2]);
  const [a, b, c] = held.reduce((best, v) => (newer(v, best) ? v : best));
  return `${a}.${b}.${c + 1}`;
}

function run(program, args, { allowFail = false } = {}) {
  // git runs without the repository's own fsmonitor and hooks (and the same in its environment, set in lock.mjs): see ship/gitsafe.rs.
  if (program === "git") args = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args];
  const r = spawnSync(program, args, { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.error) refuse(`could not run ${program}: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) refuse(`${program} ${args.slice(0, 3).join(" ")} failed: ${(r.stderr || r.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  return { ok: r.status === 0, out: r.stdout, err: r.stderr };
}
const gh = (args, opts) => run("gh", args, opts);

/** Every release of the repository, drafts included. */
function listReleases() {
  const { out } = gh(["api", `repos/${REPO}/releases?per_page=100`, "--paginate", "--slurp"]);
  const pages = JSON.parse(out || "[]");
  return Array.isArray(pages) ? pages.flat() : [];
}

function localTags() {
  return run("git", ["tag", "-l", "v*"]).out.split("\n").filter(Boolean);
}

/**
 * The v* tags the remote has, which is what counts: a tag only in this folder (a test, a tag never pushed) holds no number for
 * anyone else, and a tag pushed since the last fetch does. Refuses when the remote can't be asked, since guessing the number then
 * could reuse one.
 */
export function parseRemoteTags(text) {
  return [...new Set(String(text).split("\n").map((l) => l.split("\t")[1] ?? "").filter((r) => r.startsWith("refs/tags/")).map((r) => r.slice("refs/tags/".length).replace(/\^\{\}$/, "")))];
}
function remoteTags() {
  const r = run("git", ["ls-remote", "--tags", "origin", "v*"], { allowFail: true });
  if (!r.ok) refuse(`could not ask the remote for its tags, so the next version can't be worked out: ${(r.err || "").trim().split("\n").slice(-1)[0]}`);
  return parseRemoteTags(r.out);
}

/** One release by its id: the live state, not a listing's older copy. Null when it is gone. */
function getRelease(id) {
  const r = gh(["api", `repos/${REPO}/releases/${id}`], { allowFail: true });
  if (!r.ok) return null;
  try {
    return JSON.parse(r.out || "null");
  } catch {
    return null;
  }
}

const sleep = (seconds) => new Promise((r) => setTimeout(r, seconds * 1000));
const pollSeconds = () => Number(process.env.DRAFT_POLL_SECONDS ?? 20);

function versionArg(v) {
  if (!VERSION.test(v ?? "")) refuse(`"${v ?? ""}" is not a version like 0.1.191`);
  return v;
}
function shaArg(sha) {
  if (!SHA.test(sha ?? "")) refuse(`"${sha ?? ""}" is not a commit id (40 letters and digits)`);
  return sha;
}

/** The branch whose pushes make the drafts. */
const BRANCH = "main";

/**
 * The builds of the release workflow for one commit that a push to main started, newest first. Only those make a draft. A run a
 * tag started for the same commit (publishing makes the tag) is a different run: it builds nothing when the release is
 * published, and a run that skipped everything reads as a success, so it must never stand in for the build that made the draft.
 * (A run a tag started has the tag's name as its branch.)
 */
function runsFor(sha) {
  return allRunsFor(sha).filter((r) => r.event === "push" && r.headBranch === BRANCH);
}

function allRunsFor(sha) {
  const { out } = gh(["run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--commit", sha, "--json", "databaseId,status,conclusion,url,headSha,event,headBranch", "--limit", "20"]);
  return JSON.parse(out || "[]").filter((r) => r.headSha === sha);
}

/**
 * The builds a pushed tag started for this commit, by what they say about the draft: "running" (one is still building, and the dmg
 * in the draft is replaced by the notarized one in its last steps), "failed" (one ended any way but well: it may have been building
 * over this draft), "ok" or "none". A tag build that skipped everything (the release was published) reads as a success, and is
 * harmless here. A draft that a hand-pushed tag built is therefore held to the push to main's build AND to every tag build of the
 * commit: when the two disagree, it is for a person to publish by hand. (The card says the same: status.rs `tag_gate`.) A tag build
 * that failed only because the release job's `tag-clear` step refused, since a draft of its tag was already there, built nothing and
 * says nothing about the draft: it doesn't count.
 */
/** True when the only step of a run that failed is the release job's check for a draft or published release of the tag. */
function refusedBeforeBuilding(run) {
  const { out, ok } = gh(["run", "view", String(run.databaseId), "--repo", REPO, "--json", "jobs"], { allowFail: true });
  if (!ok) return false;
  let jobs;
  try {
    jobs = JSON.parse(out).jobs ?? [];
  } catch {
    return false;
  }
  const failedSteps = jobs.flatMap((j) => j.steps ?? []).filter((s) => s.conclusion === "failure");
  // A job that failed with no failed step (it couldn't start, or was cancelled) is something else.
  const jobWithoutStep = jobs.some((j) => j.conclusion === "failure" && !(j.steps ?? []).some((s) => s.conclusion === "failure"));
  return !jobWithoutStep && failedSteps.length > 0 && failedSteps.every((s) => String(s.name).startsWith("No draft"));
}

function tagBuildOf(sha, version) {
  const mine = allRunsFor(sha).filter((r) => r.event === "push" && r.headBranch === `v${version}`);
  const running = mine.find((r) => r.status !== "completed");
  if (running) return { state: "running", run: running };
  const failed = mine.find((r) => r.conclusion !== "success" && !refusedBeforeBuilding(r));
  if (failed) return { state: "failed", run: failed };
  return { state: mine.length ? "ok" : "none" };
}

const BASE = (v) => `https://github.com/${REPO}/releases/download/v${v}/`;

/** The update manifest of release vX: it says X and every file it points at is that release's own. Refuses, saying why. */
function checkManifest(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifest-"));
  try {
    const got = gh(["release", "download", `v${version}`, "--repo", REPO, "--pattern", "latest.json", "--dir", dir, "--clobber"], { allowFail: true });
    const file = path.join(dir, "latest.json");
    if (!got.ok || !fs.existsSync(file)) refuse(`v${version} has no latest.json, so installed apps would never see it`);
    let m;
    try {
      m = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      refuse("latest.json is not valid JSON");
    }
    if (m.version !== version) refuse(`latest.json says version ${JSON.stringify(m.version)}, not ${version}`);
    const platforms = m.platforms ?? {};
    const mac = platforms["darwin-aarch64"];
    if (!mac) refuse("latest.json has no darwin-aarch64 build");
    for (const [name, p] of Object.entries(platforms)) {
      if (!p?.signature || typeof p.signature !== "string") refuse(`latest.json: ${name} has no signature`);
      if (typeof p?.url !== "string" || !p.url.startsWith(BASE(version))) refuse(`latest.json: the url of ${name} is not a file of v${version} (${String(p?.url).slice(0, 120)})`);
    }
    return m;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function findRelease(version) {
  return listReleases().find((r) => r.tag_name === `v${version}`);
}

async function main(argv) {
  const [cmd, a, b] = argv;
  switch (cmd) {
    case "next-version": {
      const releases = listReleases().map((r) => ({ tag: r.tag_name, draft: !!r.draft, prerelease: !!r.prerelease }));
      const next = nextVersion({ tags: remoteTags(), releases });
      if (!next) refuse("there is no release or tag to count from");
      console.log(next);
      return;
    }
    case "version-for-tag": {
      if (!TAG.test(a ?? "")) refuse(`"${a ?? ""}" is not a release tag like v0.1.191`);
      console.log(a.slice(1));
      return;
    }
    case "tag-state": {
      // For a build started by a pushed tag, in the `version` job: is there anything to build? Prints `build` or `skip`. Only a
      // published release makes it skip: publishing made this tag, and that release is built and finished. Drafts are not looked
      // at here: that job's token (contents: read) is never shown drafts by GitHub. `tag-clear` does that, in the release job.
      if (!TAG.test(a ?? "")) refuse(`"${a ?? ""}" is not a release tag like v0.1.191`);
      const published = listReleases().some((r) => r.tag_name === a && !r.draft);
      if (published) console.error(`${a} is already published (publishing makes this tag): nothing to build`);
      console.log(published ? "skip" : "build");
      return;
    }
    case "tag-clear": {
      // For a build started by a pushed tag, in the `release` job before anything is made: there must be no draft of that tag, and
      // no published release of it either (the version job looked at that before the build, which takes a long time, and the release job
      // has the token that sees drafts: a release published meanwhile must not have a build uploaded into it). A draft: one
      // made by a push to main of that version was built from main's commit (publishing it would not be this tag's commit), and
      // one left by an earlier try of this tag's own build would be built over. Either way this fails, red, rather than pass without
      // having built anything: a run that built nothing must never look like the build that notarized the dmg.
      if (!TAG.test(a ?? "")) refuse(`"${a ?? ""}" is not a release tag like v0.1.191`);
      const found = listReleases().filter((r) => r.tag_name === a);
      const live = found.find((r) => !r.draft);
      if (live) refuse(`${a} is already published: a build now would upload into a release people can download. Nothing was built.`);
      const drafts = found.filter((r) => r.draft);
      if (drafts.length) refuse(`there is already a draft of ${a} (built from ${String(drafts[0].target_commitish).slice(0, 8)}): publish it, or delete it on GitHub, and run this again.`);
      console.log(`no draft of ${a} is in the way`);
      return;
    }
    case "replace": {
      const version = versionArg(a);
      const tag = `v${version}`;
      return withReleaseLock(`replacing the draft of ${tag}`, () => replaceDraft(version, tag));
    }
    case "check-manifest": {
      const version = versionArg(a);
      checkManifest(version);
      console.log(`latest.json of v${version} is right`);
      return;
    }
    case "wait": {
      const version = versionArg(a);
      const sha = shaArg(b);
      const deadline = Date.now() + Number(process.env.DRAFT_WAIT_MINUTES ?? 50) * 60_000;
      for (;;) {
        const newest = runsFor(sha)[0];
        const tag = tagBuildOf(sha, version);
        if (tag.state === "failed") refuse(`the build the tag v${version} started for ${sha.slice(0, 8)} ${tag.run.conclusion || "did not finish"}, so the draft may be half made: ${tag.run.url}. Look at it, and publish by hand if it is right.`);
        if (newest?.status === "completed" && tag.state !== "running") {
          if (newest.conclusion !== "success") refuse(`the build of ${sha.slice(0, 8)} ${newest.conclusion || "did not finish"}: ${newest.url}`);
          const draft = findRelease(version);
          if (draft?.draft && draft.target_commitish === sha) {
            console.log(`the draft of v${version} is ready: ${newest.url}`);
            return;
          }
          refuse(`the build passed but there is no draft of v${version} for ${sha.slice(0, 8)}: ${newest.url}`);
        }
        console.log(tag.state === "running" ? `building, started by the tag (${tag.run.status}): ${tag.run.url}` : newest ? `building (${newest.status}): ${newest.url}` : `no build for ${sha.slice(0, 8)} yet`);
        if (Date.now() >= deadline) refuse(newest ? `the build is still ${newest.status} after the time allowed: ${newest.url}` : `no build of ${sha.slice(0, 8)} was found in the time allowed`);
        await sleep(pollSeconds());
      }
    }
    case "publish": {
      return withReleaseLock(`publishing ${a}`, () => publish(a, b));
    }
    case "hold-back": {
      return withReleaseLock(`holding back ${a}`, () => holdBack(a));
    }
    default:
      refuse("usage: draft.mjs next-version | version-for-tag <tag> | tag-state <tag> | tag-clear <tag> | replace <version> | check-manifest <version> | wait <version> <sha> | publish <version> [sha] | hold-back <version>");
  }
}

/**
 * Deletes the older DRAFT of a version, by id. A publish (from the Ship card, on another machine) can promote a draft between the
 * listing and the delete, so each one is read again by id right before it goes, and only a release that still is a draft is deleted.
 * The delete itself can't be made conditional on GitHub's side: what is left is the few milliseconds between that read and the delete.
 */
function replaceDraft(version, tag) {
  const mine = listReleases().filter((r) => r.tag_name === tag);
  if (mine.some((r) => !r.draft)) refuse(`${tag} is already published: a published release is never deleted here`);
  const remote = run("git", ["ls-remote", "--tags", "origin", tag], { allowFail: true });
  if (localTags().includes(tag) || (remote.ok && remote.out.trim())) refuse(`the tag ${tag} already exists, so ${version} is taken`);
  let deleted = 0;
  for (const listed of mine.filter((r) => r.draft === true)) {
    const now = getRelease(listed.id);
    if (!now) continue; // already gone
    if (now.draft !== true || now.tag_name !== tag) refuse(`the release ${tag} was published while this build was starting: it is not deleted`);
    gh(["api", "-X", "DELETE", `repos/${REPO}/releases/${listed.id}`]);
    deleted++;
  }
  console.log(deleted ? `deleted the older draft of ${tag}` : `no older draft of ${tag}`);
}

async function publish(a, b) {
  const version = versionArg(a);
  const tag = `v${version}`;
  if (b !== undefined) shaArg(b);
  const drafts = listReleases().filter((r) => r.tag_name === tag);
  if (drafts.length > 1) refuse(`there is more than one release called ${tag}: delete the extra ones on GitHub first`);
  const draft = drafts[0];
  if (!draft) refuse(`there is no draft of ${tag} to publish`);
  if (!draft.draft) refuse(`${tag} is not a draft: it is already published`);
  const target = draft.target_commitish;
  if (!SHA.test(target ?? "")) refuse(`the draft of ${tag} names no commit (${String(target).slice(0, 40)}): it was not built from main`);
  if (b !== undefined && b !== target) refuse(`the draft of ${tag} was built from commit ${target.slice(0, 8)}, not ${b.slice(0, 8)}`);
  const names = (draft.assets ?? []).map((x) => x.name);
  for (const [label, ok] of [["a dmg", names.some((n) => n.endsWith(".dmg"))], ["the update archive", names.some((n) => n.endsWith(".app.tar.gz"))], ["its signature", names.some((n) => n.endsWith(".app.tar.gz.sig"))], ["latest.json", names.includes("latest.json")]]) {
    if (!ok) refuse(`the draft of ${tag} has no ${label}`);
  }
  // The draft is complete only when the build has finished: the dmg is replaced by the notarized one in its last steps.
  const newest = runsFor(target)[0];
  if (!newest) refuse(`no build of commit ${target.slice(0, 8)} is known, so the draft may not be finished`);
  if (newest.status !== "completed") refuse(`the build of commit ${target.slice(0, 8)} is still running (${newest.status}): publish when it has finished`);
  if (newest.conclusion !== "success") refuse(`the build of commit ${target.slice(0, 8)} failed (${newest.conclusion || "no result"}): ${newest.url}`);
  const built = tagBuildOf(target, version);
  if (built.state === "running") refuse(`the build the tag ${built.run.headBranch} started for commit ${target.slice(0, 8)} is still running (${built.run.status}), and it is making this draft: publish when it has finished`);
  if (built.state === "failed") refuse(`the build the tag ${built.run.headBranch} started for commit ${target.slice(0, 8)} ${built.run.conclusion || "did not finish"}, so the draft may be half made: ${built.run.url}. Publish by hand if it is right.`);
  checkManifest(version);
  // Everything above took a while, and a newer push's build may have replaced this draft since. The edit goes to this draft by its
  // id (not by tag name, which would also reach a draft made after it), and only if it is still the draft that was checked.
  const now = getRelease(draft.id);
  if (!now) refuse(`the draft of ${tag} is gone: a newer build replaced it while this was checking it`);
  if (now.draft !== true) refuse(`${tag} was published while this was checking it`);
  if (now.target_commitish !== target) refuse(`the draft of ${tag} changed while this was checking it: it is for ${String(now.target_commitish).slice(0, 8)} now, not ${target.slice(0, 8)}`);
  gh(["api", "-X", "PATCH", `repos/${REPO}/releases/${draft.id}`, "-F", "draft=false", "-f", `tag_name=${tag}`, "-f", `target_commitish=${target}`, "-f", "make_latest=true"]);
  console.log(`published ${tag} at ${target.slice(0, 8)}`);
  // What installed apps read is whichever release GitHub calls the latest: check that it is this one, now.
  const tries = Number(process.env.DRAFT_LATEST_TRIES ?? 6);
  let latest = "";
  for (let i = 0; i < tries; i++) {
    const r = gh(["api", `repos/${REPO}/releases/latest`], { allowFail: true });
    latest = r.ok ? (JSON.parse(r.out || "{}").tag_name ?? "") : "";
    if (latest === tag) {
      console.log(`GitHub's latest release is ${tag}: installed apps will be offered it`);
      return;
    }
    if (i < tries - 1) await sleep(pollSeconds());
  }
  refuse(`${tag} is published, but GitHub's latest release is ${latest || "not known yet"}, so the updater will not offer it`);
}

/** Marks a published release a prerelease and checks what GitHub now calls the latest. */
async function holdBack(a) {
  const version = versionArg(a);
  const tag = `v${version}`;
  const release = findRelease(version);
  if (!release) refuse(`there is no release ${tag}`);
  if (release.draft) refuse(`${tag} is a draft, not published: there is nothing to hold back`);
  gh(["release", "edit", tag, "--repo", REPO, "--prerelease", "--latest=false"]);
  console.log(`${tag} is marked as a prerelease`);
  const tries = Number(process.env.DRAFT_LATEST_TRIES ?? 6);
  let latest = "";
  for (let i = 0; i < tries; i++) {
    const r = gh(["api", `repos/${REPO}/releases/latest`], { allowFail: true });
    latest = r.ok ? (JSON.parse(r.out || "{}").tag_name ?? "") : "";
    if (latest && latest !== tag) {
      console.log(`GitHub's latest release is now ${latest}: apps that have not updated yet will be offered that, not ${tag}.`);
      console.log(`Apps that already updated to ${tag} are not taken back by the updater: they need a fix on top (a newer version).`);
      return;
    }
    if (i < tries - 1) await sleep(pollSeconds());
  }
  refuse(`${tag} is marked a prerelease, but GitHub's latest release is ${latest || "not known yet"}: check the releases page`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Refusal ? e.message : (e?.stack ?? String(e)));
    process.exit(1);
  });
}
