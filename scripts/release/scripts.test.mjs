// @vitest-environment node
// The release scripts a Ship run executes: that each one FAILS when its job failed (a run stops at the first failing step, so a
// script that exits 0 on failure would carry on to the next step), and the release lock they share (lock.sh, lock.mjs and the Ship
// card's lock.rs all read and write the same file). Everything runs in a throwaway repository with a fake `fastlane`, a fake App
// Store Connect tool and a fake `gh`: nothing here reaches Apple or GitHub, and the real repository's lock is never touched.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// macOS's /usr/bin/git is a shim that looks for git inside DEVELOPER_DIR, which a fake Xcode doesn't have: the real git goes first on PATH.
const realGitDir = path.dirname(spawnSync("xcrun", ["--find", "git"], { encoding: "utf8", env: { ...process.env, DEVELOPER_DIR: "" } }).stdout.trim() || "/usr/bin/git");

const git = (cwd, ...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd, encoding: "utf8" });

/** A throwaway project: its own copy of the release scripts, an origin to fetch from, a fake home, a fake Xcode and fake tools. */
function project() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ship-scripts-")));
  dirs.push(base);
  const repo = path.join(base, "repo");
  const origin = path.join(base, "origin.git");
  fs.mkdirSync(path.join(repo, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(repo, "apple"), { recursive: true });
  fs.cpSync(here, path.join(repo, "scripts", "release"), { recursive: true, filter: (src) => !/\.test\.mjs$|node_modules/.test(src) });
  fs.writeFileSync(path.join(repo, "apple", "README"), "x");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  git(base, "init", "-q", "--bare", origin);
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main");
  git(repo, "fetch", "-q", "origin");
  // A home with the App Store Connect ids (never a key) and a fake tool in place of Aly's asc.swift.
  const home = path.join(base, "home");
  fs.mkdirSync(path.join(home, ".appstoreconnect"), { recursive: true });
  fs.writeFileSync(path.join(home, ".appstoreconnect", "lantern.env"), "ASC_KEY_ID=KEY\nASC_ISSUER_ID=ISSUER\n");
  const bin = path.join(base, "bin");
  fs.mkdirSync(bin);
  // A fake Xcode that is new enough.
  const xcode = path.join(base, "Xcode.app");
  fs.mkdirSync(path.join(xcode, "Contents", "Developer"), { recursive: true });
  fs.writeFileSync(path.join(xcode, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>99.0</string></dict></plist>`);
  const lock = path.join(repo, ".git", "lantern-release.lock");
  const write = (name, body) => {
    const f = path.join(bin, name);
    fs.writeFileSync(f, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    return f;
  };
  const env = (extra = {}) => ({ PATH: `${bin}:${realGitDir}:${process.env.PATH}`, HOME: home, DEVELOPER_DIR: path.join(xcode, "Contents", "Developer"), LANTERN_TESTFLIGHT_LOG: path.join(base, "tf.log"), COMPLIANCE_POLL_SECONDS: "0", ...extra });
  const run = (script, args = [], extra = {}) => spawnSync("bash", [path.join(repo, "scripts", "release", script), ...args], { cwd: repo, encoding: "utf8", env: env(extra), timeout: 60_000 });
  return { base, repo, lock, bin, write, env, run, home };
}

const holder = (p, over = {}) => {
  const f = { token: "tok123", pid: String(process.pid), what: "shipping Lantern", since: String(Math.floor(Date.now() / 1000)), ...over };
  fs.writeFileSync(p.lock, `token=${f.token}\npid=${f.pid}\nwhat=${f.what}\nsince=${f.since}\n`);
  return f;
};

describe("testflight-compliance.sh", () => {
  const fakeAsc = (p, { state = "VALID", patch = "HTTP 200" } = {}) => {
    const tool = p.write("asc-fake", `if [ "$1" = GET ]; then printf '"id" : "build-1"\\n"processingState" : "${state}"\\n'; else echo '${patch}'; fi`);
    return { ASC_TOOL: tool };
  };

  it("succeeds when the build is processed and Apple takes the encryption answer", () => {
    const p = project();
    const r = p.run("testflight-compliance.sh", ["143"], fakeAsc(p));
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("build 143 is build-1 and VALID");
  });

  it("FAILS when the build never finishes processing (it used to exit 0 and let the run go on)", () => {
    const p = project();
    const r = p.run("testflight-compliance.sh", ["143"], fakeAsc(p, { state: "PROCESSING" }));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("did not finish processing");
  });

  it("FAILS when Apple does not take the answer", () => {
    const p = project();
    const r = p.run("testflight-compliance.sh", ["143"], fakeAsc(p, { patch: "HTTP 403 forbidden" }));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("did not accept");
  });

  it("needs a build number", () => {
    const p = project();
    expect(p.run("testflight-compliance.sh", [], fakeAsc(p)).status).toBe(1);
  });
});

describe("testflight.sh", () => {
  const fakeFastlane = (p, { rc = 0, tag = "143" } = {}) => p.write("fastlane", `echo "Build ${tag} of Lantern uploaded"\n${tag ? `git -C .. tag mobile-build-0.1.0-${tag}` : "true"}\nexit ${rc}`);

  it("succeeds when the lane uploads and makes the build the run planned", () => {
    const p = project();
    fakeFastlane(p);
    const r = p.run("testflight.sh", ["143"], { ASC_TOOL: "true" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.existsSync(p.lock), "the lock is let go when the script ends").toBe(false);
  });

  it("FAILS when the lane fails (it used to end in grep|tail|cut and exit 0)", () => {
    const p = project();
    fakeFastlane(p, { rc: 7, tag: "" });
    const r = p.run("testflight.sh", ["143"], { ASC_TOOL: "true" });
    expect(r.status).toBe(7);
    expect(r.stdout).toContain("fastlane failed (exit 7)");
  });

  it("FAILS when the lane made another build than the run planned, since the steps after it are for the planned one", () => {
    const p = project();
    fakeFastlane(p, { tag: "144" });
    const r = p.run("testflight.sh", ["143"], { ASC_TOOL: "true" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("did not make build 143");
  });

  it("takes a build number that is only digits", () => {
    const p = project();
    fakeFastlane(p);
    const r = p.run("testflight.sh", ["143; rm -rf ~"], { ASC_TOOL: "true" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("usage");
  });

  /** A lane that records the commit it was started on, and makes build 143. */
  const recordingFastlane = (p) => p.write("fastlane", `git -C .. rev-parse HEAD > "${path.join(p.base, "built-sha")}"\ngit -C .. tag mobile-build-0.1.0-143\nexit 0`);
  const head = (p) => git(p.repo, "rev-parse", "HEAD").stdout.trim();
  const advance = (p) => {
    fs.writeFileSync(path.join(p.repo, "apple", "later"), "y");
    git(p.repo, "add", ".");
    git(p.repo, "commit", "-q", "-m", "later");
    git(p.repo, "push", "-q", "origin", "main");
    return head(p);
  };
  const built = (p) => fs.readFileSync(path.join(p.base, "built-sha"), "utf8").trim();

  it("builds exactly the commit it is given, not whatever origin/main has become since", () => {
    const p = project();
    recordingFastlane(p);
    const confirmed = head(p);
    const newer = advance(p);
    expect(newer).not.toBe(confirmed);
    const r = p.run("testflight.sh", ["143", confirmed], { ASC_TOOL: "true" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(built(p)).toBe(confirmed);
  });

  it("with no commit it builds the newest origin/main, as it always did", () => {
    const p = project();
    recordingFastlane(p);
    const newer = advance(p);
    const r = p.run("testflight.sh", ["143"], { ASC_TOOL: "true" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(built(p)).toBe(newer);
  });

  it("builds the confirmed commit again when its worktree is already there at another one", () => {
    const p = project();
    recordingFastlane(p);
    const first = head(p);
    advance(p);
    expect(p.run("testflight.sh", [], { ASC_TOOL: "true" }).status).toBe(0);
    git(p.repo, "tag", "-d", "mobile-build-0.1.0-143");
    const r = p.run("testflight.sh", ["143", first], { ASC_TOOL: "true" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(built(p)).toBe(first);
  });

  /** A lane that records what its worktree looks like when it starts (status with ignored files, and the files it can see). */
  const looksAt = (p) => p.write("fastlane", `git -C .. status --porcelain --ignored --untracked-files=all > "${path.join(p.base, "seen-status")}"\ncat ../apple/README > "${path.join(p.base, "seen-readme")}"\nls -A .. > "${path.join(p.base, "seen-ls")}"\ngit -C .. tag mobile-build-0.1.0-143\nexit 0`);
  const wtOf = (p) => path.join(p.base, "lantern-wt", "testflight");
  const seen = (p, name) => fs.readFileSync(path.join(p.base, name), "utf8");

  it("with a commit, builds a worktree that has nothing else in it: not a changed tracked file, an ignored file or a new one (and cleans nothing outside it)", () => {
    const p = project();
    looksAt(p);
    const first = head(p);
    fs.appendFileSync(path.join(p.repo, ".git", "info", "exclude"), "*.env\nnode_modules/\n");
    expect(p.run("testflight.sh", ["143", first], { ASC_TOOL: "true" }).status).toBe(0);
    git(p.repo, "tag", "-d", "mobile-build-0.1.0-143");
    const wt = wtOf(p);
    fs.writeFileSync(path.join(wt, "apple", "README"), "edited");
    fs.writeFileSync(path.join(wt, "apple", "fastlane.env"), "SECRET=1");
    fs.mkdirSync(path.join(wt, "apple", "node_modules", "x"), { recursive: true });
    fs.writeFileSync(path.join(wt, "apple", "node_modules", "x", "i.js"), "1");
    fs.writeFileSync(path.join(wt, "apple", "new.swift"), "1");
    const outside = path.join(p.base, "lantern-wt", "keep.txt");
    fs.writeFileSync(outside, "mine");
    fs.writeFileSync(path.join(p.repo, "mine.env"), "mine");
    const r = p.run("testflight.sh", ["143", first], { ASC_TOOL: "true" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(seen(p, "seen-status")).toBe("");
    expect(seen(p, "seen-readme")).toBe("x");
    expect(fs.existsSync(path.join(wt, "apple", "fastlane.env"))).toBe(false);
    expect(fs.readFileSync(outside, "utf8")).toBe("mine");
    expect(fs.readFileSync(path.join(p.repo, "mine.env"), "utf8"), "the project's own checkout is never cleaned").toBe("mine");
  });

  it("with a commit, also removes a git repository nested in the worktree (a package checkout), so the next build isn't refused for it", () => {
    const p = project();
    looksAt(p);
    const first = head(p);
    fs.appendFileSync(path.join(p.repo, ".git", "info", "exclude"), ".build/\n");
    expect(p.run("testflight.sh", ["143", first], { ASC_TOOL: "true" }).status).toBe(0);
    git(p.repo, "tag", "-d", "mobile-build-0.1.0-143");
    const nested = path.join(wtOf(p), "apple", ".build", "checkouts", "pkg");
    fs.mkdirSync(nested, { recursive: true });
    git(nested, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(nested, "Package.swift"), "x");
    git(nested, "add", ".");
    git(nested, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x");
    const r = p.run("testflight.sh", ["143", first], { ASC_TOOL: "true" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.existsSync(path.join(wtOf(p), "apple", ".build"))).toBe(false);
    expect(seen(p, "seen-status")).toBe("");
  });

  it("without a commit (the hand run) leaves the worktree as it was, as before", () => {
    const p = project();
    looksAt(p);
    expect(p.run("testflight.sh", ["143"], { ASC_TOOL: "true" }).status).toBe(0);
    git(p.repo, "tag", "-d", "mobile-build-0.1.0-143");
    fs.writeFileSync(path.join(wtOf(p), "apple", "new.swift"), "1");
    expect(p.run("testflight.sh", ["143"], { ASC_TOOL: "true" }).status).toBe(0);
    expect(seen(p, "seen-status")).toContain("new.swift");
  });

  it("refuses to clean a build worktree that isn't a checkout of this repository of its own, and removes nothing from it", () => {
    const p = project();
    looksAt(p);
    const wt = wtOf(p);
    fs.mkdirSync(wt, { recursive: true });
    git(wt, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(wt, "precious.txt"), "mine");
    const r = p.run("testflight.sh", ["143", head(p)], { ASC_TOOL: "true" });
    expect(r.status, r.stdout).toBe(1);
    expect(r.stdout).toMatch(/another repository|isn't a checkout of its own|worktree/);
    expect(fs.readFileSync(path.join(wt, "precious.txt"), "utf8")).toBe("mine");
    expect(fs.existsSync(path.join(p.base, "seen-status")), "nothing was built").toBe(false);
  });

  it("refuses a commit that is not 40 hex digits, one without a build number, one that isn't here and one main no longer has", () => {
    const p = project();
    recordingFastlane(p);
    for (const bad of ["main", "origin/main", "HEAD", "abc123", "A".repeat(40), "z".repeat(40), `${head(p)}; rm -rf ~`, `${head(p)} --force`]) {
      const r = p.run("testflight.sh", ["143", bad], { ASC_TOOL: "true" });
      expect(r.status, bad).toBe(1);
      expect(r.stdout).toContain("usage");
    }
    expect(p.run("testflight.sh", ["", head(p)], { ASC_TOOL: "true" }).status).toBe(1);
    const gone = p.run("testflight.sh", ["143", "b".repeat(40)], { ASC_TOOL: "true" });
    expect(gone.status).toBe(1);
    expect(gone.stdout).toContain("isn't here");
    // A commit that was never on main (a local branch).
    git(p.repo, "checkout", "-q", "-b", "side");
    fs.writeFileSync(path.join(p.repo, "apple", "side"), "z");
    git(p.repo, "add", ".");
    git(p.repo, "commit", "-q", "-m", "side");
    const off = p.run("testflight.sh", ["143", head(p)], { ASC_TOOL: "true" });
    expect(off.status).toBe(1);
    expect(off.stdout).toContain("no longer on origin/main");
    expect(fs.existsSync(path.join(p.base, "built-sha")), "nothing was built").toBe(false);
    expect(fs.existsSync(p.lock), "and the lock is let go").toBe(false);
  });

  it("is refused, before it does anything, while another release holds the lock", () => {
    const p = project();
    fakeFastlane(p);
    holder(p, { what: "shipping Lantern" });
    const r = p.run("testflight.sh", ["143"], { ASC_TOOL: "true" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Another release is running: shipping Lantern");
    expect(fs.existsSync(path.join(p.base, "lantern-wt")), "it never got as far as making its worktree").toBe(false);
  });
});

describe("the release lock", () => {
  const take = (p, extra = {}, hold = "") =>
    spawnSync("bash", ["-c", `source "${path.join(p.repo, "scripts/release/lock.sh")}"; release_lock_take "testing" "${p.repo}"; echo took; ${hold}`], { encoding: "utf8", env: p.env(extra) });

  it("is taken, held while the script runs and let go at the end", () => {
    const p = project();
    const r = take(p, {}, `cat "${p.lock}"`);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(/token=[0-9a-f]{32}\npid=\d+\nwhat=testing\nsince=\d+/);
    expect(fs.existsSync(p.lock)).toBe(false);
  });

  it("refuses a second release, naming what the first is doing", () => {
    const p = project();
    holder(p, { what: "installing Lantern 0.1.191" });
    const r = take(p);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Another release is running: installing Lantern 0.1.191");
    expect(fs.existsSync(p.lock), "a refused release never removes the holder's lock").toBe(true);
  });

  it("takes over a lock whose process is gone, or that is too old", () => {
    const p = project();
    const gone = spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
    holder(p, { pid: gone });
    expect(take(p).status).toBe(0);
    holder(p, { since: String(Math.floor(Date.now() / 1000) - 7 * 3600) });
    expect(take(p).status).toBe(0);
    fs.writeFileSync(p.lock, "garbage");
    expect(take(p).status).toBe(0);
  });

  it("lets a script run by a Ship run through, if the run's token is the lock's", () => {
    const p = project();
    holder(p, { token: "runtoken" });
    expect(take(p, { LANTERN_RELEASE_LOCK: "runtoken" }).status).toBe(0);
    expect(fs.existsSync(p.lock), "the script does not take the run's lock away").toBe(true);
    const wrong = take(p, { LANTERN_RELEASE_LOCK: "someone-elses" });
    expect(wrong.status).toBe(1);
    expect(wrong.stdout).toContain("no longer holds the lock");
    fs.rmSync(p.lock);
    expect(take(p, { LANTERN_RELEASE_LOCK: "runtoken" }).status, "a token whose lock is gone is no pass").toBe(1);
  });

  it("is adopted by the script a run hands it to (the swap, which quits the app that held it) and let go when that ends", () => {
    const p = project();
    const gone = spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
    holder(p, { token: "runtoken", pid: gone });
    const r = take(p, { LANTERN_RELEASE_LOCK: "runtoken", LANTERN_RELEASE_HANDOFF: "1" }, `grep pid "${p.lock}"; grep token "${p.lock}"`);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).not.toContain(`pid=${gone}`);
    expect(r.stdout).toContain("token=runtoken");
    expect(fs.existsSync(p.lock)).toBe(false);
  });

  it("is checked by swap-mac.sh before it touches anything", () => {
    const p = project();
    holder(p, { what: "shipping Lantern" });
    const r = p.run("swap-mac.sh", ["0.1.191"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Another release is running");
    fs.rmSync(p.lock);
    // With the lock free it takes it, finds nothing staged, stops, and lets go.
    const none = p.run("swap-mac.sh", ["0.1.999"]);
    expect(none.status).toBe(1);
    expect(none.stdout).toContain("stage it first");
    expect(fs.existsSync(p.lock)).toBe(false);
  });

  it("is not handed on to the app the swap starts: the lock's variables (and the chat's CLAUDE ones) are taken out of its environment", () => {
    const p = project();
    const r = spawnSync("bash", ["-c", `source "${path.join(p.repo, "scripts/release/lock.sh")}"; release_env_clean; env | grep -E '^(CLAUDE|LANTERN_RELEASE|KEEP)'`], {
      encoding: "utf8",
      env: p.env({ LANTERN_RELEASE_LOCK: "runtoken", LANTERN_RELEASE_HANDOFF: "1", LANTERN_RELEASE_LOCK_MAX_AGE: "5", CLAUDE_CONFIG_DIR: "/x", CLAUDECODE: "1", KEEP_ME: "yes" }),
    });
    expect(r.stdout.trim()).toBe("KEEP_ME=yes");
    // And swap-mac.sh does it before it opens the app, on both ways of opening it.
    const swap = fs.readFileSync(path.join(p.repo, "scripts/release/swap-mac.sh"), "utf8");
    const clean = swap.indexOf("release_env_clean\n");
    expect(clean).toBeGreaterThan(0);
    expect(clean).toBeLessThan(swap.indexOf("osascript -e 'tell application \"Finder\"")) ;
  });

  it("is shared with node: draft.mjs publish and hold-back are refused while another release holds it", () => {
    const p = project();
    holder(p, { what: "shipping Lantern" });
    for (const args of [["publish", "0.1.191"], ["hold-back", "0.1.191"]]) {
      const r = spawnSync("node", [path.join(p.repo, "scripts/release/draft.mjs"), ...args], { cwd: p.repo, encoding: "utf8", env: p.env() });
      expect(r.status, args.join(" ")).toBe(1);
      expect(r.stderr).toContain("Another release is running: shipping Lantern");
    }
  });

  it("lets a node release through with the run's token and refuses a wrong one", () => {
    const p = project();
    holder(p, { token: "runtoken" });
    const run = (token) => spawnSync("node", [path.join(p.repo, "scripts/release/draft.mjs"), "publish", "not-a-version"], { cwd: p.repo, encoding: "utf8", env: p.env({ LANTERN_RELEASE_LOCK: token }) });
    // With the right token it gets as far as checking its arguments; with a wrong one it stops at the lock.
    expect(run("runtoken").stderr).toContain("is not a version");
    expect(run("wrong").stderr).toContain("no longer holds the lock");
  });

  it("is held by one process and refused to the other when two start at once", async () => {
    const p = project();
    const start = () =>
      new Promise((resolve) => {
        const c = spawn("bash", ["-c", `source "${path.join(p.repo, "scripts/release/lock.sh")}"; release_lock_take race "${p.repo}"; echo took; sleep 1`], { env: p.env() });
        let out = "";
        c.stdout.on("data", (d) => (out += d));
        c.on("close", (code) => resolve({ code, out }));
      });
    const results = await Promise.all([start(), start(), start()]);
    expect(results.filter((r) => r.code === 0).length).toBe(1);
    expect(results.filter((r) => r.code === 1).every((r) => r.out.includes("Another release is running"))).toBe(true);
  });

  /** `count` releases, some in bash and some in node, all released at the same moment by a file appearing. Each holds the lock for a moment. */
  const race = async (p, count, kinds = ["bash", "node"]) => {
    const go = path.join(p.base, "go");
    fs.rmSync(go, { force: true });
    const nodeScript = path.join(p.base, "race.mjs");
    fs.writeFileSync(
      nodeScript,
      `import fs from "node:fs";
import { withReleaseLock } from ${JSON.stringify(path.join(p.repo, "scripts/release/lock.mjs"))};
while (!fs.existsSync(${JSON.stringify(go)})) {}
try {
  await withReleaseLock("race", async () => { console.log("took"); await new Promise((r) => setTimeout(r, 700)); }, ${JSON.stringify(p.repo)});
} catch (e) { console.log(e.message); process.exit(1); }
`,
    );
    const bashScript = `while [ ! -e "${go}" ]; do :; done; source "${path.join(p.repo, "scripts/release/lock.sh")}"; release_lock_take race "${p.repo}"; echo took; sleep 0.7`;
    const starts = Array.from({ length: count }, (_, i) =>
      new Promise((resolve) => {
        const kind = kinds[i % kinds.length];
        const c = kind === "node" ? spawn("node", [nodeScript], { env: p.env() }) : spawn("bash", ["-c", bashScript], { env: p.env() });
        let out = "";
        c.stdout.on("data", (d) => (out += d));
        c.on("close", (code) => resolve({ code, out, kind }));
      }),
    );
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(go, "");
    return Promise.all(starts);
  };

  for (const kinds of [["bash"], ["node"], ["bash", "node"]]) {
    it(`is taken by only one of many releases racing for the same stale lock (${kinds.join(" and ")})`, async () => {
      const p = project();
      const gone = spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
      for (let round = 0; round < 5; round++) {
        holder(p, { pid: gone, token: `stale${round}` });
        const results = await race(p, 10, kinds);
        const took = results.filter((r) => r.out.includes("took"));
        expect(took.length, `round ${round}: ${JSON.stringify(results)}`).toBe(1);
        expect(results.filter((r) => r.code === 0).length, `round ${round}`).toBe(1);
        expect(results.filter((r) => r.code !== 0).every((r) => r.out.includes("Another release is running")), `round ${round}: ${JSON.stringify(results)}`).toBe(true);
        expect(fs.readdirSync(path.dirname(p.lock)).filter((f) => f.startsWith("lantern-release")), `round ${round}: nothing left behind`).toEqual([]);
      }
    }, 60_000);
  }

  it("never moves a lock that isn't the one it read as stale, nor makes one where there is none (bash and node)", async () => {
    const p = project();
    const since = Math.floor(Date.now() / 1000);
    const live = (token) => `token=${token}\npid=${process.pid}\nwhat=somebody\nsince=${since}\n`;
    const sh = (call) => spawnSync("bash", ["-c", `source "${path.join(p.repo, "scripts/release/lock.sh")}"; _LOCK_PATH="${p.lock}"; ${call}`], { encoding: "utf8", env: p.env() });
    const { takeOver, identity } = await import(path.join(p.repo, "scripts/release/lock.mjs"));
    const left = () => fs.readdirSync(path.dirname(p.lock)).filter((f) => f.startsWith("lantern-release"));
    // A live lock was linked since the taker read a stale one (or none): the taker's turn leaves it exactly as it is.
    fs.writeFileSync(p.lock, live("live"));
    expect(sh('_lock_takeover "old"').status).toBe(0);
    expect(takeOver(p.lock, "old")).toBe(true);
    expect(fs.readFileSync(p.lock, "utf8")).toBe(live("live"));
    expect(left()).toEqual(["lantern-release.lock"]);
    // No lock at all: nothing is made, nothing is moved.
    fs.rmSync(p.lock);
    expect(sh('_lock_takeover "old"').status).toBe(0);
    expect(takeOver(p.lock, "old")).toBe(true);
    expect(left()).toEqual([]);
    // A taker that looks at a lock that is missing (released since) just links its own: it is taken without any takeover.
    expect(identity(p.lock)).toBe(null);
    const r = take(p);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    // The file that was read as stale is removed; one that isn't a lock is known by what it says.
    fs.writeFileSync(p.lock, "garbage");
    const seen = identity(p.lock);
    expect(seen).toMatch(/^\?/);
    fs.writeFileSync(p.lock, "other garbage");
    expect(takeOver(p.lock, seen)).toBe(true);
    expect(fs.existsSync(p.lock), "a different file is not the one that was seen").toBe(true);
    expect(takeOver(p.lock, identity(p.lock))).toBe(true);
    expect(fs.existsSync(p.lock)).toBe(false);
    fs.writeFileSync(p.lock, "garbage");
    expect(sh(`_lock_takeover "$(_lock_identity "${p.lock}")"`).status).toBe(0);
    expect(fs.existsSync(p.lock)).toBe(false);
    expect(left()).toEqual([]);
  });

  it("does not take a lock a hand-off rewrote (the same token, another process) for the stale one that was read (bash and node)", async () => {
    const p = project();
    const gone = spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
    const sh = (call) => spawnSync("bash", ["-c", `source "${path.join(p.repo, "scripts/release/lock.sh")}"; _LOCK_PATH="${p.lock}"; ${call}`], { encoding: "utf8", env: p.env() });
    const { takeOver, identity } = await import(path.join(p.repo, "scripts/release/lock.mjs"));
    const now = Math.floor(Date.now() / 1000);
    const body = (pid, since) => `token=same\npid=${pid}\nwhat=shipping\nsince=${since}\n`;
    for (const take of [(seen) => sh(`_lock_takeover "${seen}"`).status === 0, (seen) => takeOver(p.lock, seen)]) {
      fs.writeFileSync(p.lock, body(gone, now));
      const seenSh = sh("_lock_identity \"$_LOCK_PATH\"").stdout.trim();
      const seenJs = identity(p.lock);
      expect(seenSh).toBe(seenJs);
      // The script the lock was handed to rewrote it: the same token, itself as the holder.
      fs.writeFileSync(p.lock, body(process.pid, now));
      expect(identity(p.lock)).not.toBe(seenJs);
      expect(sh("_lock_identity \"$_LOCK_PATH\"").stdout.trim()).not.toBe(seenSh);
      take(seenSh);
      expect(fs.readFileSync(p.lock, "utf8"), "the handed-off lock is left alone").toBe(body(process.pid, now));
    }
  });

  it("clears a takeover lock that a taker left behind (its process gone, or old), waits for a live one, and judges it by when it was made", () => {
    const p = project();
    const gone = spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
    const mutex = `${p.lock}.takeover`;
    const now = () => Math.floor(Date.now() / 1000);
    const body = (pid, since) => `token=other\npid=${pid}\nwhat=x\nsince=${since}\n`;
    holder(p, { pid: gone });
    // A live taker's turn that just began: wait for it, touch nothing, even if the file's own time is old.
    fs.writeFileSync(mutex, body(process.pid, now()));
    const old = new Date(Date.now() - 5 * 60_000);
    fs.utimesSync(mutex, old, old);
    const sh = (call) => spawnSync("bash", ["-c", `source "${path.join(p.repo, "scripts/release/lock.sh")}"; _LOCK_PATH="${p.lock}"; ${call}`], { encoding: "utf8", env: p.env() });
    expect(sh('_lock_takeover "old"').status, "bash waits").toBe(1);
    expect(fs.existsSync(mutex)).toBe(true);
    // Its process is gone, or what it says is old.
    for (const text of [body(gone, now()), body(process.pid, now() - 300)]) {
      fs.writeFileSync(mutex, text);
      expect(sh('_lock_takeover "old"').status, "this look clears it").toBe(1);
      expect(fs.existsSync(mutex)).toBe(false);
    }
  });

  it("clears a takeover lock that a taker left behind when it died, and waits for one that is fresh", () => {
    const p = project();
    const gone = spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
    holder(p, { pid: gone });
    const mutex = `${p.lock}.takeover`;
    fs.writeFileSync(mutex, "token=other\n");
    const old = new Date(Date.now() - 5 * 60_000);
    fs.utimesSync(mutex, old, old);
    const r = take(p);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.existsSync(mutex)).toBe(false);
  });
});

describe("the other scripts a run uses", () => {
  it("wait-release.sh fails unless the release run succeeded", () => {
    const p = project();
    p.write("gh", `case "$*" in *"run list"*) echo 77;; *"run view"*) echo "completed failure";; *) echo "draft=true";; esac`);
    const r = p.run("wait-release.sh", ["0.1.191"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("did not succeed");
  });

  it("wait-release.sh says a run that skipped every job skipped, and does not call it a success", () => {
    const p = project();
    const stub = (release) => p.write("gh", `case "$*" in *"run list"*) echo 77;; *"--json jobs"*) echo "${release}";; *"run view"*) echo "completed success";; *) echo "draft=true";; esac`);
    stub("skipped");
    const skipped = p.run("wait-release.sh", ["0.1.191"]);
    expect(skipped.status).toBe(1);
    expect(skipped.stdout).toMatch(/skipped the build.*skipped/);
    expect(skipped.stdout).not.toContain("draft=true");
    stub("success");
    const built = p.run("wait-release.sh", ["0.1.191"]);
    expect(built.status, built.stdout + built.stderr).toBe(0);
    expect(built.stdout).toContain("draft=true");
  });
});

describe("stage-mac.sh", () => {
  // Fake tools, each steered by an FAKE_* variable passed to p.run: gh downloads an empty dmg
  // into the --dir (unless FAKE_GH_DOWNLOAD=0), hdiutil records that it was called, ditto makes
  // the app's folder, and codesign, spctl and xcrun stand in for the real checks.
  const fakeTools = (p) => {
    p.write("gh", `while [ $# -gt 0 ]; do
  if [ "$1" = "--dir" ]; then
    shift
    if [ "\${FAKE_GH_DOWNLOAD:-1}" = "1" ]; then : > "$1/Lantern_aarch64.dmg"; fi
  fi
  shift
done`);
    p.write("hdiutil", `echo "hdiutil $*" >> "\${FAKE_HDIUTIL_LOG}"`);
    p.write("ditto", `mkdir -p "$2"`);
    p.write("defaults", `echo 0.0.0-fake`);
    p.write("codesign", `case "$1" in
  --verify) exit "\${FAKE_CODESIGN_VERIFY:-0}" ;;
  -dv) printf "Authority=Developer ID Application: Aly Yakan (\${FAKE_TEAM_ID:-2NT5QR24SX})\\nTeamIdentifier=\${FAKE_TEAM_ID:-2NT5QR24SX}\\n" ;;
esac
exit 0`);
    p.write("spctl", `if [ "\${FAKE_SPCTL_RC:-0}" = "0" ]; then echo "Lantern.app: accepted"; else echo "Lantern.app: rejected"; fi
echo "source=\${FAKE_SPCTL_SOURCE:-Notarized Developer ID}"
exit "\${FAKE_SPCTL_RC:-0}"`);
    p.write("xcrun", `case "$1" in
  stapler)
    case "$3" in
      *.app) echo "Lantern.app: does not have a ticket stapled to it"; exit 65 ;;
      *.dmg) if [ "\${FAKE_STAPLER_DMG_RC:-0}" = "0" ]; then echo "The ticket (stapled) is valid."; else echo "The ticket is not valid."; fi; exit "\${FAKE_STAPLER_DMG_RC:-0}" ;;
    esac
    ;;
esac
exit 0`);
  };

  let stageCount = 0;
  // A version unique to this test, and never a real one: the script's /tmp folders are removed after each run.
  const stage = (p, extra = {}) => {
    const v = `0.0.0-test-${process.pid}-${++stageCount}`;
    try {
      return p.run("stage-mac.sh", [v], { FAKE_HDIUTIL_LOG: path.join(p.base, "hdiutil.log"), ...extra });
    } finally {
      for (const kind of ["dl", "mount", "install"]) fs.rmSync(`/tmp/lantern-${kind}-${v}`, { recursive: true, force: true });
    }
  };

  it("passes a good release", () => {
    const p = project();
    fakeTools(p);
    const r = stage(p);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain("codesign: ok");
    expect(r.stdout).toContain("The ticket (stapled) is valid.");
  });

  it("FAILS on a bad ticket on the dmg, before the dmg is attached", () => {
    const p = project();
    fakeTools(p);
    const r = stage(p, { FAKE_STAPLER_DMG_RC: "1" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("stapler: the dmg's ticket is not valid");
    expect(fs.existsSync(path.join(p.base, "hdiutil.log")), "hdiutil was not called").toBe(false);
  });

  it("FAILS when the signature is broken (a failed codesign --verify used to go unnoticed)", () => {
    const p = project();
    fakeTools(p);
    const r = stage(p, { FAKE_CODESIGN_VERIFY: "1" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("signature is not valid");
  });

  it("FAILS when the app is signed by another team (the -dv grep used to accept any TeamIdentifier)", () => {
    const p = project();
    fakeTools(p);
    const r = stage(p, { FAKE_TEAM_ID: "ABCDE12345" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("unexpected TeamIdentifier");
  });

  it("FAILS when spctl rejects the app", () => {
    const p = project();
    fakeTools(p);
    const r = stage(p, { FAKE_SPCTL_RC: "1" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("not notarized");
  });

  it("FAILS when spctl exits 0 but the app has no Notarized Developer ID source", () => {
    const p = project();
    fakeTools(p);
    const r = stage(p, { FAKE_SPCTL_SOURCE: "Developer ID" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("no source=Notarized Developer ID");
  });

  it("FAILS when the download leaves no dmg", () => {
    const p = project();
    fakeTools(p);
    expect(stage(p, { FAKE_GH_DOWNLOAD: "0" }).status).not.toBe(0);
  });
});

describe("end-app.sh, which swap-mac.sh waits for the old Lantern with", () => {
  /** Starts an app that quits the way `body` says, then runs `script` with its pid in $PID. */
  const withApp = (body, script) =>
    spawnSync("bash", ["-c", `source "${path.join(here, "end-app.sh")}"
bash -c '${body}' & PID=$!
sleep 0.5
${script}
kill -KILL $PID 2>/dev/null; true`], { encoding: "utf8", timeout: 30_000 });

  it("lets an app that quits by itself go, without a signal", () => {
    const r = withApp("sleep 1", 'end_app $PID 10 1; echo "rc=$?"');
    expect(r.stdout.trim()).toBe("rc=0");
  });

  it("ends an app that is frozen, and what it had started", () => {
    const r = withApp("sleep 60 & wait", 'CHILD=$(pgrep -P $PID); end_app $PID 1 2; echo "rc=$?"; wait_gone $PID 0 && echo app gone; wait_gone $CHILD 3 && echo child gone');
    expect(r.stdout).toContain("hadn't quit after 1 seconds");
    expect(r.stdout).toContain("rc=0\napp gone\nchild gone");
  });

  it("doesn't end the swap itself, which the Ship card starts as a child of the app", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "end-app-"));
    dirs.push(dir);
    const [app, swap, out] = ["app.sh", "swap.sh", "out.txt"].map((f) => path.join(dir, f));
    fs.writeFileSync(swap, `source "${path.join(here, "end-app.sh")}"\nend_app $PPID 0 1\necho survived\n`);
    fs.writeFileSync(app, `bash "${swap}" >"${out}" 2>&1 &\nwait\n`);
    // Reaped by node as soon as it goes; the swap is left to finish by itself.
    await new Promise((resolve) => spawn("bash", [app], { stdio: "ignore" }).on("exit", resolve));
    await expect.poll(() => fs.readFileSync(out, "utf8"), { timeout: 10_000 }).toContain("survived");
  }, 15_000);

  it("kills an app that doesn't listen to being ended", () => {
    const r = withApp('trap "" TERM; while true; do sleep 0.2; done', 'end_app $PID 1 1; echo "rc=$?"; wait_gone $PID 0 && echo app gone');
    expect(r.stdout).toContain("rc=0\napp gone");
  });

  it("is asked before swap-mac.sh replaces anything, and a Lantern that won't go stops the swap", () => {
    const swap = fs.readFileSync(path.join(here, "swap-mac.sh"), "utf8");
    const waits = swap.indexOf('end_app "$OLD_PID" 40 || exit 1');
    expect(waits).toBeGreaterThan(0);
    expect(waits).toBeLessThan(swap.indexOf("mv /Applications/Lantern.app /Applications/Lantern.app.old"));
  });
});
