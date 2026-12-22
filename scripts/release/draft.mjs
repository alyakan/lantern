#!/usr/bin/env node
// What CI and the Ship card both need to know about a Mac release's draft. Every command here is something a person (or
// Lantern's Ship card, from its checked-in recipe) can run by hand:
//
//   draft.mjs next-version              the version the next build is for: the newest one anyone holds, plus one patch
//   draft.mjs version-for-tag v0.1.191  a tag build's version (refuses anything that isn't a plain vX.Y.Z)
//   draft.mjs replace 0.1.191           deletes the older DRAFT of that version (never a published release)
//   draft.mjs check-manifest 0.1.191    the draft's latest.json says that version and points at that release's files
//   draft.mjs wait 0.1.191 <sha>        waits until the build of that commit has finished well and its draft is there
//   draft.mjs publish 0.1.191 [sha]     promotes the draft: makes the tag at the commit it was built from and publishes it
//   draft.mjs hold-back 0.1.191         rollback: marks the published release a prerelease, so GitHub's "latest" (what the
//                                       updater reads) goes back to the one before. It deletes nothing and never un-publishes.
//
// publish and hold-back take the release lock (lock.mjs) like the shell scripts do: one release at a time.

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

/** The builds of the release workflow for one commit, newest first. */
function runsFor(sha) {
  const { out } = gh(["run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--commit", sha, "--json", "databaseId,status,conclusion,url,headSha", "--limit", "20"]);
  return JSON.parse(out || "[]").filter((r) => r.headSha === sha);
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
      const next = nextVersion({ tags: localTags(), releases });
      if (!next) refuse("there is no release or tag to count from");
      console.log(next);
      return;
    }
    case "version-for-tag": {
      if (!TAG.test(a ?? "")) refuse(`"${a ?? ""}" is not a release tag like v0.1.191`);
      console.log(a.slice(1));
      return;
    }
    case "replace": {
      const version = versionArg(a);
      const tag = `v${version}`;
      const mine = listReleases().filter((r) => r.tag_name === tag);
      if (mine.some((r) => !r.draft)) refuse(`${tag} is already published: a published release is never deleted here`);
      const remote = run("git", ["ls-remote", "--tags", "origin", tag], { allowFail: true });
      if (localTags().includes(tag) || (remote.ok && remote.out.trim())) refuse(`the tag ${tag} already exists, so ${version} is taken`);
      const drafts = mine.filter((r) => r.draft === true);
      for (const d of drafts) gh(["api", "-X", "DELETE", `repos/${REPO}/releases/${d.id}`]);
      console.log(drafts.length ? `deleted the older draft of ${tag}` : `no older draft of ${tag}`);
      return;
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
        if (newest?.status === "completed") {
          if (newest.conclusion !== "success") refuse(`the build of ${sha.slice(0, 8)} ${newest.conclusion || "did not finish"}: ${newest.url}`);
          const draft = findRelease(version);
          if (draft?.draft && draft.target_commitish === sha) {
            console.log(`the draft of v${version} is ready: ${newest.url}`);
            return;
          }
          refuse(`the build passed but there is no draft of v${version} for ${sha.slice(0, 8)}: ${newest.url}`);
        }
        console.log(newest ? `building (${newest.status}): ${newest.url}` : `no build for ${sha.slice(0, 8)} yet`);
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
      refuse("usage: draft.mjs next-version | version-for-tag <tag> | replace <version> | check-manifest <version> | wait <version> <sha> | publish <version> [sha] | hold-back <version>");
  }
}

async function publish(a, b) {
  const version = versionArg(a);
  const tag = `v${version}`;
  if (b !== undefined) shaArg(b);
  const draft = findRelease(version);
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
  checkManifest(version);
  gh(["release", "edit", tag, "--repo", REPO, "--draft=false", "--tag", tag, "--target", target, "--latest"]);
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
