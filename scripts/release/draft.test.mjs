// @vitest-environment node
// The release scripts that CI and the Ship card share (draft.mjs, bump-version.mjs, release-notes.sh) and the shape of release.yml,
// tested against a fake `gh` (scripts/release/fake/gh) and a throwaway git repository: nothing here reaches GitHub.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import cases from "./next-version.cases.json";
import { nextVersion } from "./draft.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const DRAFT = path.join(here, "draft.mjs");
const FAKE_GH = path.join(here, "fake", "gh");
const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const git = (cwd, ...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd, encoding: "utf8" });

const release = (tag, over = {}) => ({ id: Math.floor(Math.random() * 1e6) + 1000, tag_name: tag, name: `Lantern ${tag}`, draft: false, prerelease: false, target_commitish: SHA, created_at: "2026-12-20T10:00:00Z", assets: [], ...over });
const manifestFor = (v, over = {}) => ({
  version: v,
  notes: "x",
  pub_date: "2026-12-20T10:00:00Z",
  platforms: { "darwin-aarch64": { signature: "c2ln", url: `https://github.com/alyakan/lantern/releases/download/v${v}/Lantern_aarch64.app.tar.gz` } },
  ...over,
});
const READY_ASSETS = [{ name: "Lantern_0.1.191_aarch64.dmg" }, { name: "Lantern_aarch64.app.tar.gz" }, { name: "Lantern_aarch64.app.tar.gz.sig" }, { name: "latest.json" }];
const goodRun = { databaseId: 7, headSha: SHA, status: "completed", conclusion: "success", url: "https://github.com/alyakan/lantern/actions/runs/7", workflowName: "Release", event: "push", headBranch: "main" };

/**
 * A git repo with `tags` (pushed to its `origin`, a bare repository beside it) and `localTags` (only in the folder), a `gh` that
 * answers from `state`, and a way to run draft.mjs against them.
 */
function world({ tags = [], localTags = [], releases = [], runs = [], manifest, afterList, runJobs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-test-"));
  dirs.push(dir);
  const repo = path.join(dir, "repo");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "start");
  const origin = path.join(dir, "origin.git");
  git(dir, "init", "-q", "--bare", origin);
  git(repo, "remote", "add", "origin", origin);
  for (const t of [...tags, ...localTags]) git(repo, "tag", t);
  for (const t of tags) git(repo, "push", "-q", "origin", `refs/tags/${t}`);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.symlinkSync(FAKE_GH, path.join(bin, "gh"));
  const stateFile = path.join(dir, "gh.json");
  fs.writeFileSync(stateFile, JSON.stringify({ releases, runs, manifest, tags: [...tags, ...localTags], afterList, runJobs }));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_STATE: stateFile, GITHUB_REPOSITORY: "alyakan/lantern", DRAFT_POLL_SECONDS: "0.01", DRAFT_WAIT_MINUTES: "0.001", DRAFT_LATEST_TRIES: "2" };
  const state = () => JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const run = (...args) => {
    const r = spawnSync("node", [DRAFT, ...args], { cwd: repo, env, encoding: "utf8" });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const asked = (needle) => (state().calls ?? []).filter((c) => c.join(" ").includes(needle));
  return { dir, repo, run, state, asked };
}

describe("the next version", () => {
  for (const c of cases) {
    it(c.name, () => {
      expect(nextVersion({ tags: c.tags, releases: c.releases ?? [] })).toBe(c.next);
    });
  }

  it("is printed by `next-version` from the repository's tags and GitHub's releases", () => {
    const w = world({ tags: ["v0.1.189", "v0.1.190"], releases: [release("v0.1.190"), release("v0.1.191", { prerelease: true }), release("v0.1.192", { draft: true })] });
    expect(w.run("next-version")).toMatchObject({ code: 0, out: "0.1.192" });
  });

  it("counts the tags the remote has, not the ones only in this folder (as CI, which reads what the remote has)", () => {
    const w = world({ tags: ["v0.1.190"], localTags: ["v0.1.250"], releases: [] });
    expect(w.run("next-version")).toMatchObject({ code: 0, out: "0.1.191" });
  });
  it("counts a tag the remote has that this folder never fetched", () => {
    const w = world({ tags: ["v0.1.190"] });
    git(w.repo, "tag", "-d", "v0.1.190");
    expect(w.run("next-version")).toMatchObject({ code: 0, out: "0.1.191" });
  });
  it("refuses, rather than guess, when the remote can't be asked", () => {
    const w = world({ tags: ["v0.1.190"] });
    git(w.repo, "remote", "set-url", "origin", path.join(w.dir, "nowhere.git"));
    const r = w.run("next-version");
    expect(r.code).not.toBe(0);
    expect(r.out).toBe("");
    expect(r.err).toMatch(/remote/);
  });

  it("says so, and prints nothing, when there is nothing to count from", () => {
    const w = world();
    const r = w.run("next-version");
    expect(r.code).not.toBe(0);
    expect(r.out).toBe("");
  });
});

describe("the version a tag build has", () => {
  it("is the tag's own, when it is a plain version", () => {
    expect(world().run("version-for-tag", "v0.1.191")).toMatchObject({ code: 0, out: "0.1.191" });
  });
  it("refuses a tag name that is anything else, so it never reaches a shell", () => {
    for (const bad of ["v0.1", "0.1.191", "v0.1.191; rm -rf ~", "v0.1.191-rc1", "$(id)"]) {
      const r = world().run("version-for-tag", bad);
      expect(r.code, bad).not.toBe(0);
      expect(r.out, bad).toBe("");
    }
  });
});

describe("a build a pushed tag started", () => {
  it("is skipped when that tag's release is already published: publishing made the tag, nothing is left to build", () => {
    const w = world({ tags: ["v0.1.191"], releases: [release("v0.1.191", { id: 11 })] });
    expect(w.run("tag-state", "v0.1.191")).toMatchObject({ code: 0, out: "skip" });
  });
  it("is skipped for a prerelease too (a release held back still is published)", () => {
    const w = world({ tags: ["v0.1.191"], releases: [release("v0.1.191", { id: 11, prerelease: true })] });
    expect(w.run("tag-state", "v0.1.191")).toMatchObject({ code: 0, out: "skip" });
  });
  it("builds when there is no release of that version, as a tag always did (the hand-made release)", () => {
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 10 })] });
    expect(w.run("tag-state", "v0.1.191")).toMatchObject({ code: 0, out: "build" });
  });
  it("never skips on a draft: a run that skipped would pass for the build that notarized the dmg, and the version job can't see drafts anyway", () => {
    const w = world({ releases: [release("v0.1.191", { id: 11, draft: true, target_commitish: SHA })] });
    expect(w.run("tag-state", "v0.1.191")).toMatchObject({ code: 0, out: "build" });
  });
  it("refuses anything that is not a plain tag", () => {
    expect(world().run("tag-state", "v0.1.191; id").code).not.toBe(0);
    expect(world().run("tag-clear", "main").code).not.toBe(0);
  });

  describe("before it makes anything", () => {
    it("fails, red, when a draft of that tag exists, whichever commit it was built from (a skipped run must never look like a finished build)", () => {
      for (const target of [SHA, OTHER]) {
        const w = world({ releases: [release("v0.1.191", { id: 11, draft: true, target_commitish: target })] });
        const r = w.run("tag-clear", "v0.1.191");
        expect(r.code, target).not.toBe(0);
        expect(r.out).toBe("");
        expect(r.err).toMatch(/draft/);
      }
    });
    it("fails when that tag's release was published after the version job looked (a build must not be uploaded into it), a prerelease too", () => {
      for (const extra of [{}, { prerelease: true }]) {
        const w = world({ releases: [release("v0.1.191", { id: 11, ...extra })] });
        const r = w.run("tag-clear", "v0.1.191");
        expect(r.code, JSON.stringify(extra)).not.toBe(0);
        expect(r.out).toBe("");
        expect(r.err).toMatch(/already published/);
      }
    });
    it("passes when there is neither a draft nor a published release of that tag, whatever the other versions are", () => {
      const w = world({ releases: [release("v0.1.190", { id: 10 }), release("v0.1.192", { id: 12, draft: true })] });
      expect(w.run("tag-clear", "v0.1.191")).toMatchObject({ code: 0 });
    });
  });
});

describe("replacing an older draft", () => {
  it("deletes the draft of that version, and only it", () => {
    const old = release("v0.1.191", { id: 11, draft: true });
    const other = release("v0.1.192", { id: 12, draft: true });
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 10 }), old, other] });
    expect(w.run("replace", "0.1.191").code).toBe(0);
    expect(w.state().releases.map((r) => r.id)).toEqual([10, 12]);
    expect(w.asked("-X DELETE")).toHaveLength(1);
  });
  it("has nothing to do when there is no draft", () => {
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 10 })] });
    expect(w.run("replace", "0.1.191").code).toBe(0);
    expect(w.asked("-X DELETE")).toHaveLength(0);
  });
  it("never deletes a release that is published", () => {
    const w = world({ tags: ["v0.1.191"], releases: [release("v0.1.191", { id: 11 })] });
    const r = w.run("replace", "0.1.191");
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/published/);
    expect(w.state().releases).toHaveLength(1);
  });
  it("refuses to delete a draft that was published between the listing and the delete", () => {
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 10 }), release("v0.1.191", { id: 11, draft: true })], afterList: { id: 11, set: { draft: false } } });
    const r = w.run("replace", "0.1.191");
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/published/);
    expect(w.asked("-X DELETE")).toHaveLength(0);
    expect(w.state().releases.map((x) => x.id)).toEqual([10, 11]);
  });
  it("is fine when the draft is already gone by then (another build deleted it)", () => {
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 10 }), release("v0.1.191", { id: 11, draft: true })], afterList: { id: 11, remove: true } });
    expect(w.run("replace", "0.1.191").code).toBe(0);
    expect(w.asked("-X DELETE")).toHaveLength(0);
  });
  it("takes the release lock, so it waits for (and refuses beside) a release that is running", () => {
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 10 }), release("v0.1.191", { id: 11, draft: true })] });
    const lock = path.join(w.repo, ".git", "lantern-release.lock");
    fs.writeFileSync(lock, `token=other\npid=${process.pid}\nwhat=a release\nsince=${Math.floor(Date.now() / 1000)}\n`);
    const r = w.run("replace", "0.1.191");
    expect(r.code).not.toBe(0);
    expect(w.asked("-X DELETE")).toHaveLength(0);
    expect(w.state().releases).toHaveLength(2);
  });
  it("refuses when the tag is already in the repository (a tag build got there first)", () => {
    const w = world({ tags: ["v0.1.191"], releases: [release("v0.1.191", { id: 11, draft: true })] });
    const r = w.run("replace", "0.1.191");
    expect(r.code).not.toBe(0);
    expect(w.asked("-X DELETE")).toHaveLength(0);
  });
});

describe("the update manifest", () => {
  const draft = (m) => release("v0.1.191", { draft: true, assets: READY_ASSETS, manifest: m });
  it("passes when it says the version and points at that release's files", () => {
    const w = world({ releases: [draft(manifestFor("0.1.191"))] });
    expect(w.run("check-manifest", "0.1.191").code).toBe(0);
  });
  for (const [name, m, why] of [
    ["another version", manifestFor("0.1.190"), /version/],
    ["a file of another release", manifestFor("0.1.191", { platforms: { "darwin-aarch64": { signature: "c2ln", url: "https://github.com/alyakan/lantern/releases/download/v0.1.190/Lantern_aarch64.app.tar.gz" } } }), /url/],
    ["a file somewhere else", manifestFor("0.1.191", { platforms: { "darwin-aarch64": { signature: "c2ln", url: "https://evil.example/Lantern_aarch64.app.tar.gz" } } }), /url/],
    ["no signature", manifestFor("0.1.191", { platforms: { "darwin-aarch64": { signature: "", url: "https://github.com/alyakan/lantern/releases/download/v0.1.191/Lantern_aarch64.app.tar.gz" } } }), /signature/],
    ["no Apple Silicon build", manifestFor("0.1.191", { platforms: {} }), /darwin-aarch64/],
  ]) {
    it(`fails for ${name}`, () => {
      const r = world({ releases: [draft(m)] }).run("check-manifest", "0.1.191");
      expect(r.code).not.toBe(0);
      expect(r.err).toMatch(why);
    });
  }
  it("fails when the release has no latest.json at all", () => {
    const r = world({ releases: [release("v0.1.191", { draft: true, assets: [] })] }).run("check-manifest", "0.1.191");
    expect(r.code).not.toBe(0);
  });
});

describe("publishing a draft", () => {
  const ready = (over = {}) => release("v0.1.191", { id: 21, draft: true, target_commitish: SHA, assets: READY_ASSETS, manifest: manifestFor("0.1.191"), created_at: "2026-12-20T12:00:00Z", ...over });

  it("promotes the draft at the commit it was built from: no rebuild, and it becomes the latest release", () => {
    const w = world({ tags: ["v0.1.190"], releases: [release("v0.1.190", { id: 20 }), ready()], runs: [goodRun] });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r, r.err).toMatchObject({ code: 0 });
    const edit = w.asked("-X PATCH")[0];
    expect(edit).toEqual(["api", "-X", "PATCH", "repos/alyakan/lantern/releases/21", "-F", "draft=false", "-f", "tag_name=v0.1.191", "-f", `target_commitish=${SHA}`, "-f", "make_latest=true"]);
    expect(w.asked("release edit")).toHaveLength(0);
    expect(w.state().tags).toContain("v0.1.191");
    expect(w.state().releases.find((x) => x.id === 21).draft).toBe(false);
    expect(w.asked("release create")).toHaveLength(0);
  });

  it("publishes the commit the draft says, not whatever the caller thinks main is", () => {
    const w = world({ releases: [ready({ target_commitish: OTHER })], runs: [{ ...goodRun, headSha: OTHER }] });
    expect(w.run("publish", "0.1.191").code).toBe(0);
    expect(w.asked("-X PATCH")[0]).toContain(`target_commitish=${OTHER}`);
  });

  const refusals = [
    ["the draft is for another commit than the one shown", () => world({ releases: [ready({ target_commitish: OTHER })], runs: [{ ...goodRun, headSha: OTHER }] }), [SHA], /commit/],
    ["it is already published", () => world({ tags: ["v0.1.191"], releases: [ready({ draft: false })], runs: [goodRun] }), [SHA], /draft/],
    ["there is no such draft", () => world({ releases: [], runs: [goodRun] }), [SHA], /draft/],
    ["its build is still running (the dmg is not notarized yet)", () => world({ releases: [ready()], runs: [{ ...goodRun, status: "in_progress", conclusion: "" }] }), [SHA], /running|finished/],
    ["its build failed", () => world({ releases: [ready()], runs: [{ ...goodRun, conclusion: "failure" }] }), [SHA], /failed|success/],
    ["no build is known for that commit", () => world({ releases: [ready()], runs: [] }), [SHA], /build/],
    ["its update manifest is wrong", () => world({ releases: [ready({ manifest: manifestFor("0.1.190") })], runs: [goodRun] }), [SHA], /version/],
    ["the commit is not a commit id", () => world({ releases: [ready()], runs: [goodRun] }), ["main"], /commit/],
  ];
  for (const [name, make, args, why] of refusals) {
    it(`refuses when ${name}, and changes nothing`, () => {
      const w = make();
      const r = w.run("publish", "0.1.191", ...args);
      expect(r.code).not.toBe(0);
      expect(r.err).toMatch(why);
      expect(w.asked("-X PATCH")).toHaveLength(0);
    });
  }

  it("edits the draft it checked, by its id, and refuses when it was published in the meantime (another machine got there first)", () => {
    const w = world({ releases: [ready()], runs: [goodRun], afterList: { id: 21, set: { draft: false }, on: "download" } });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/published/);
    expect(w.asked("-X PATCH")).toHaveLength(0);
  });
  it("refuses when a newer build replaced the draft after it was checked (it is gone)", () => {
    const w = world({ releases: [ready()], runs: [goodRun], afterList: { id: 21, remove: true, on: "download" } });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/gone|replaced/);
    expect(w.asked("-X PATCH")).toHaveLength(0);
  });
  it("refuses when the draft was rebuilt for another commit after it was checked", () => {
    const w = world({ releases: [ready()], runs: [goodRun], afterList: { id: 21, set: { target_commitish: OTHER }, on: "download" } });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/changed|another commit|for bbbbbbbb/);
    expect(w.asked("-X PATCH")).toHaveLength(0);
  });
  it("never publishes by tag name: with two releases of the same name it refuses instead of picking one", () => {
    const w = world({ releases: [ready(), ready({ id: 22 })], runs: [goodRun] });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/more than one/);
    expect(w.asked("-X PATCH")).toHaveLength(0);
  });

  it("never takes a run a tag started for the same commit as the build: a skipped one reads as a success, even newest first", () => {
    const tagRun = { ...goodRun, databaseId: 9, headBranch: "v0.1.191", event: "push", conclusion: "success", url: "https://github.com/alyakan/lantern/actions/runs/9" };
    // The real build failed; the tag's run (listed first, as the newest) skipped everything and says success.
    const w = world({ releases: [ready()], runs: [tagRun, { ...goodRun, conclusion: "failure" }] });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/failed/);
    expect(w.asked("-X PATCH")).toHaveLength(0);
    // With only the tag's run there is no build to go by at all.
    const only = world({ releases: [ready()], runs: [tagRun] });
    const o = only.run("publish", "0.1.191", SHA);
    expect(o.code).not.toBe(0);
    expect(o.err).toMatch(/no build/);
    // Nor is a run of another event (a manual or scheduled run of the workflow) one of main's pushes.
    for (const other of [{ event: "workflow_dispatch" }, { event: "pull_request" }, { headBranch: "feature" }]) {
      const x = world({ releases: [ready()], runs: [{ ...goodRun, ...other }] });
      expect(x.run("publish", "0.1.191", SHA).code, JSON.stringify(other)).not.toBe(0);
    }
  });

  it("refuses a draft a hand-pushed tag is still building (an old good run of main must not stand in for it), and one whose tag build did not end well", () => {
    const tagRun = (over) => ({ ...goodRun, databaseId: 9, headBranch: "v0.1.191", url: "https://github.com/alyakan/lantern/actions/runs/9", ...over });
    const running = world({ releases: [ready()], runs: [goodRun, tagRun({ status: "in_progress", conclusion: "" })] });
    const r = running.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/still running/);
    for (const conclusion of ["failure", "cancelled"]) {
      const w = world({ releases: [ready()], runs: [goodRun, tagRun({ conclusion })] });
      const x = w.run("publish", "0.1.191", SHA);
      expect(x.code, conclusion).not.toBe(0);
      expect(x.err, conclusion).toMatch(/by hand/);
      expect(w.asked("-X PATCH")).toHaveLength(0);
    }
    // A tag run that failed only because its draft check refused (a draft of its tag was already there) built nothing: it doesn't block.
    // (The card says the same: status.rs `tag_gate`.)
    const refusedJobs = (steps) => ({ 9: { jobs: [{ name: "release", conclusion: "failure", steps: steps.map(([name, conclusion]) => ({ name, conclusion })) }] } });
    const refusedOnly = refusedJobs([["Checkout", "success"], ["No draft or published release of this tag is in the way", "failure"], ["Build", "skipped"]]);
    const refused = world({ releases: [ready()], runs: [goodRun, tagRun({ conclusion: "failure" })], runJobs: refusedOnly });
    expect(refused.run("publish", "0.1.191", SHA), "refused before building").toMatchObject({ code: 0 });
    const alsoBroke = refusedJobs([["No draft or published release of this tag is in the way", "failure"], ["Notarize", "failure"]]);
    const worse = world({ releases: [ready()], runs: [goodRun, tagRun({ conclusion: "failure" })], runJobs: alsoBroke });
    expect(worse.run("publish", "0.1.191", SHA).code).not.toBe(0);
    const otherStep = world({ releases: [ready()], runs: [goodRun, tagRun({ conclusion: "failure" })], runJobs: refusedJobs([["Build", "failure"]]) });
    expect(otherStep.run("publish", "0.1.191", SHA).code).not.toBe(0);
    // A tag run that finished well (or skipped everything because the release was published) changes nothing: main's build is still the one.
    expect(world({ releases: [ready()], runs: [goodRun, tagRun({})] }).run("publish", "0.1.191", SHA)).toMatchObject({ code: 0 });
    // A run of another tag for the same commit is not this version's.
    expect(world({ releases: [ready()], runs: [goodRun, tagRun({ headBranch: "v0.1.192", conclusion: "failure" })] }).run("publish", "0.1.191", SHA)).toMatchObject({ code: 0 });
  });

  it("says so when, once published, the updater would still not serve it (a newer release is the latest)", () => {
    const newer = release("v0.1.192", { id: 30, created_at: "2026-12-21T10:00:00Z" });
    const w = world({ tags: ["v0.1.192"], releases: [newer, ready({ created_at: "2026-12-20T10:00:00Z" })], runs: [goodRun] });
    const r = w.run("publish", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/latest/);
  });
});

describe("waiting for the draft", () => {
  it("is ready once the build for that commit finished well and its draft is there", () => {
    const w = world({ releases: [release("v0.1.191", { draft: true, target_commitish: SHA, assets: READY_ASSETS })], runs: [goodRun] });
    expect(w.run("wait", "0.1.191", SHA)).toMatchObject({ code: 0 });
  });
  it("fails, with the run's address, when the build failed", () => {
    const w = world({ releases: [], runs: [{ ...goodRun, conclusion: "failure" }] });
    const r = w.run("wait", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(goodRun.url);
  });
  it("fails when the build never shows up in time (it does not wait forever, and does not say it is ready)", () => {
    const r = world().run("wait", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.out).not.toMatch(/ready/);
  });
  it("does not take a skipped tag run for the build: only the push to main counts", () => {
    const tagRun = { ...goodRun, databaseId: 9, headBranch: "v0.1.191" };
    const r = world({ releases: [], runs: [tagRun, { ...goodRun, conclusion: "failure" }] }).run("wait", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/failure/);
    const ok = world({ releases: [release("v0.1.191", { draft: true, target_commitish: SHA, assets: READY_ASSETS })], runs: [tagRun, goodRun] });
    expect(ok.run("wait", "0.1.191", SHA)).toMatchObject({ code: 0 });
  });
  it("keeps waiting while a hand-pushed tag's build of the commit is still running, and fails when it did not end well", () => {
    const draft = release("v0.1.191", { draft: true, target_commitish: SHA, assets: READY_ASSETS });
    const tagRun = (over) => ({ ...goodRun, databaseId: 9, headBranch: "v0.1.191", ...over });
    const slow = world({ releases: [draft], runs: [goodRun, tagRun({ status: "in_progress", conclusion: "" })] }).run("wait", "0.1.191", SHA);
    expect(slow.code).not.toBe(0);
    expect(slow.out).toMatch(/started by the tag/);
    expect(slow.out).not.toMatch(/ready/);
    const bad = world({ releases: [draft], runs: [goodRun, tagRun({ conclusion: "failure" })] }).run("wait", "0.1.191", SHA);
    expect(bad.code).not.toBe(0);
    expect(bad.err).toMatch(/by hand/);
  });
  it("fails when the build passed but made no draft", () => {
    const r = world({ runs: [goodRun] }).run("wait", "0.1.191", SHA);
    expect(r.code).not.toBe(0);
  });
});

describe("the version bump", () => {
  /** The five files bump-version.mjs edits, at `v`, in a throwaway folder. */
  function files(v) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bump-test-"));
    dirs.push(dir);
    fs.mkdirSync(path.join(dir, "src-tauri"));
    fs.writeFileSync(path.join(dir, "package.json"), `{\n  "name": "lantern",\n  "version": "${v}"\n}\n`);
    fs.writeFileSync(path.join(dir, "package-lock.json"), `{\n  "name": "lantern",\n  "version": "${v}",\n  "packages": {\n    "": {\n      "name": "lantern",\n      "version": "${v}"\n    }\n  }\n}\n`);
    fs.writeFileSync(path.join(dir, "src-tauri", "tauri.conf.json"), `{\n  "version": "${v}"\n}\n`);
    fs.writeFileSync(path.join(dir, "src-tauri", "Cargo.toml"), `[package]\nname = "lantern"\nversion = "${v}"\n`);
    fs.writeFileSync(path.join(dir, "src-tauri", "Cargo.lock"), `[[package]]\nname = "lantern"\nversion = "${v}"\n`);
    return dir;
  }
  const bump = (dir, ...args) => {
    const r = spawnSync("node", [path.join(here, "bump-version.mjs"), ...args], { cwd: dir, encoding: "utf8" });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };

  it("writes the version into all five files", () => {
    const dir = files("0.1.190");
    expect(bump(dir, "0.1.191").code).toBe(0);
    for (const f of ["package.json", "package-lock.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
      expect(fs.readFileSync(path.join(dir, f), "utf8"), f).toContain("0.1.191");
      expect(fs.readFileSync(path.join(dir, f), "utf8"), f).not.toContain("0.1.190");
    }
  });
  it("still refuses the same version by hand, as before", () => {
    expect(bump(files("0.1.191"), "0.1.191").code).not.toBe(0);
  });
  it("accepts the same version in CI, where a tag pushed after an old-style version PR already has it", () => {
    const dir = files("0.1.191");
    const r = bump(dir, "0.1.191", "--ci");
    expect(r.code).toBe(0);
    expect(fs.readFileSync(path.join(dir, "package.json"), "utf8")).toContain("0.1.191");
  });
  it("never goes down, even in CI", () => {
    expect(bump(files("0.1.192"), "0.1.191", "--ci").code).not.toBe(0);
  });
});

describe("the release notes", () => {
  /** A commit that changes a file (the notes list the history of paths, and an empty commit has none). */
  const change = (repo, subject) => {
    fs.appendFileSync(path.join(repo, "f.txt"), `${subject}\n`);
    git(repo, "add", "f.txt");
    git(repo, "commit", "-q", "-m", subject);
  };

  it("can be written for a commit that has no tag yet, from the newest tag before it", () => {
    const w = world({ tags: [] });
    git(w.repo, "tag", "v0.1.1");
    change(w.repo, "feat: the first thing");
    change(w.repo, "chore: release 0.1.2");
    change(w.repo, "fix: the second thing");
    const sha = git(w.repo, "rev-parse", "HEAD").stdout.trim();
    const r = spawnSync("bash", [path.join(repoRoot, ".github", "release-notes.sh"), "v0.1.2", sha], { cwd: w.repo, encoding: "utf8" });
    expect(r.stdout).toContain("- The first thing");
    expect(r.stdout).toContain("- The second thing");
    expect(r.stdout).not.toContain("release 0.1.2");
  });
  it("still works from a tag, as before", () => {
    const w = world({ tags: [] });
    git(w.repo, "tag", "v0.1.1");
    change(w.repo, "feat: only this");
    git(w.repo, "tag", "v0.1.2");
    const r = spawnSync("bash", [path.join(repoRoot, ".github", "release-notes.sh"), "v0.1.2"], { cwd: w.repo, encoding: "utf8" });
    expect(r.stdout).toContain("- Only this");
  });
});

describe("release.yml", () => {
  const yml = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8");
  const job = (name) => {
    const start = yml.indexOf(`\n  ${name}:\n`);
    expect(start, `job ${name}`).toBeGreaterThan(-1);
    const next = yml.slice(start + 1).search(/\n  [a-z]+:\n/);
    return next < 0 ? yml.slice(start) : yml.slice(start, start + 1 + next);
  };

  it("builds on every push to main, and still on a v* tag", () => {
    expect(yml).toMatch(/on:\n {2}push:\n {4}branches: \[main\]\n {4}tags: \["v\*"\]/);
  });
  it("lets a newer push to main replace the build of an older one, and never cancels a tag build", () => {
    expect(yml).toMatch(/concurrency:/);
    expect(yml).toMatch(/cancel-in-progress: \$\{\{ github\.ref_type != 'tag' \}\}/);
  });
  it("works the version out once, in a job of its own", () => {
    expect(job("version")).toContain("scripts/release/draft.mjs");
    expect(job("version")).toMatch(/next-version/);
    expect(job("version")).toMatch(/version-for-tag/);
  });
  it("writes the version into the five files in both jobs' checkouts, and never commits or pushes it", () => {
    expect(job("build")).toContain("bump-version.mjs");
    expect(job("release")).toContain("bump-version.mjs");
    expect(yml).not.toMatch(/git (commit|push)/);
    expect(yml).not.toMatch(/--tag-name|gh release create/);
  });
  it("lets a push to main use the maintainer's Mac like a tag, only for a pusher in CI_RUNNER_USERS, and only when pick-runner.sh finds it free", () => {
    const pick = job("pick");
    expect(pick).toMatch(/USE_MAC: \$\{\{ contains\(fromJSON\(vars\.CI_RUNNER_USERS \|\| '\[\]'\), github\.actor\) \}\}/);
    expect(pick).not.toMatch(/ref_type/);
    expect(pick).toContain("bash .github/pick-runner.sh");
    // Only the compile goes there: it holds no secrets, and the release job (signing) stays on GitHub's.
    expect(job("build")).toMatch(/needs\.pick\.outputs\.mac == 'true'/);
    expect(job("release")).toMatch(/runs-on: macos-latest/);
    expect(job("release")).not.toMatch(/CI_RUNNER/);
    expect(job("build")).not.toMatch(/secrets\./);
  });
  it("makes a draft at the commit, named for the version, replacing an older draft of it", () => {
    const r = job("release");
    expect(r).toContain("releaseDraft: true");
    expect(r).toMatch(/commitish: \$\{\{ github\.sha \}\}/);
    expect(r).toContain("draft.mjs replace");
    expect(r).toContain("draft.mjs check-manifest");
  });
  it("builds nothing for a tag whose release is already published (publishing makes the tag, and would rebuild it)", () => {
    expect(job("version")).toContain("draft.mjs tag-state");
    // The draft check is in the job whose token GitHub shows drafts to, before anything is made.
    expect(job("release")).toContain("draft.mjs tag-clear");
    expect(job("release").indexOf("draft.mjs tag-clear")).toBeLessThan(job("release").indexOf("tauri-apps/tauri-action"));
    expect(job("version")).not.toContain("tag-clear");
    expect(job("version")).toMatch(/skip: \$\{\{ steps\.v\.outputs\.skip \}\}/);
    for (const name of ["pick", "build", "release"]) expect(job(name), name).toMatch(/if: needs\.version\.outputs\.skip != 'true'/);
  });
  it("looks again, in the release job, for a draft or a published release of its tag, using that job's own token, before it builds into anything", () => {
    const r = job("release");
    expect(r).toMatch(/permissions:\n\s+contents: write/);
    const step = r.slice(r.indexOf("- name: No draft or published release of this tag is in the way"));
    const block = step.slice(0, step.indexOf("\n      - name:", 10));
    expect(block).toContain("GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    expect(block).toContain("draft.mjs tag-clear");
    expect(block).toContain("if: github.ref_type == 'tag'");
    expect(r.indexOf("No draft or published release")).toBeLessThan(r.indexOf("tauri-apps/tauri-action"));
  });
  it("takes its version from the version job, not from the ref name", () => {
    expect(job("release")).not.toContain("github.ref_name");
    expect(job("build")).not.toContain("github.ref_name");
  });
});
