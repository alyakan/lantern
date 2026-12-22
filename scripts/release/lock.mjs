// The release lock for Node scripts (draft.mjs publish): the same file, in the same key=value format, as lock.sh and the Ship card
// (src-tauri/src/ship/lock.rs). See lock.sh for how it works. Only one release runs at a time in a repository.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const LOCK_FILE_NAME = "lantern-release.lock";
const MAX_AGE_SECONDS = Number(process.env.LANTERN_RELEASE_LOCK_MAX_AGE ?? 21600);

export function lockPath(repoDir = ".") {
  const r = spawnSync("git", ["-C", repoDir, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const dir = r.stdout.trim();
  return path.join(path.isAbsolute(dir) ? dir : path.join(repoDir, dir), LOCK_FILE_NAME);
}

export function readLock(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const out = {};
  for (const line of text.split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out.token ? { token: out.token, pid: Number(out.pid), what: out.what ?? "", since: Number(out.since ?? 0) } : null;
}

function alive(pid) {
  if (!(pid > 1)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

export function stale(holder, nowSeconds = Math.floor(Date.now() / 1000)) {
  return !alive(holder.pid) || nowSeconds - holder.since > MAX_AGE_SECONDS;
}

/** Takes the lock for `what`, runs `fn`, lets go. Throws an Error with the reason when another release holds it. */
export async function withReleaseLock(what, fn, repoDir = ".") {
  const file = lockPath(repoDir);
  if (!file) throw new Error("release lock: not in a git repository");
  const given = process.env.LANTERN_RELEASE_LOCK;
  if (given) {
    // Started by a run that holds the lock: it must be this very lock.
    if (readLock(file)?.token !== given) throw new Error("release lock: the run that started this no longer holds the lock, so this stops.");
    return fn();
  }
  const token = crypto.randomBytes(16).toString("hex");
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `token=${token}\npid=${process.pid}\nwhat=${what}\nsince=${Math.floor(Date.now() / 1000)}\n`);
  try {
    let taken = false;
    for (let tries = 0; tries < 2 && !taken; tries++) {
      try {
        fs.linkSync(tmp, file);
        taken = true;
      } catch {
        const holder = readLock(file);
        if (holder && !stale(holder)) throw new Error(`Another release is running: ${holder.what}. Wait for it to finish, or stop it from the Ship card.`);
        fs.rmSync(file, { force: true });
      }
    }
    if (!taken) throw new Error("release lock: could not take the lock");
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  try {
    return await fn();
  } finally {
    if (readLock(file)?.token === token) fs.rmSync(file, { force: true });
  }
}
