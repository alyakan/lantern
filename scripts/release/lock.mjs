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

const TAKEOVER_STALE_MS = 60_000;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Takes a stale lock out of the way, for one taker at a time (`seen` is the token read as stale; "" for a file that isn't a lock).
 * Two takers that both read the same stale lock must not both remove it: the first would link its own lock and the second would then
 * delete that one, and both would hold the lock. So taking over is done under a second lock of its own (`<lock>.takeover`), made by
 * linking (whole or not at all; one left by a taker that died is cleared after a minute). Whoever holds it renames the lock file to a
 * name of its own (atomic) and reads its token again: the one it read as stale means it is the stale one, deleted; any other means a
 * live lock was just made, and it is linked back. Returns true when it took its turn (look again), false when another is at it (wait).
 */
export function takeOver(file, seen, tmp) {
  const mutex = `${file}.takeover`;
  try {
    fs.linkSync(tmp, mutex);
  } catch {
    try {
      if (Date.now() - fs.statSync(mutex).mtimeMs > TAKEOVER_STALE_MS) fs.rmSync(mutex, { force: true });
    } catch {}
    return false;
  }
  const moved = `${file}.stale.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    // Our turn: look again. Another taker may have finished its own turn first, and the file is its live lock now: leave it alone.
    if ((readLock(file)?.token ?? "") !== seen) return true;
    try {
      fs.renameSync(file, moved);
    } catch {
      return true; // Gone already.
    }
    if ((readLock(moved)?.token ?? "") !== seen) {
      try {
        fs.linkSync(moved, file);
      } catch {}
    }
    return true;
  } finally {
    fs.rmSync(moved, { force: true });
    fs.rmSync(mutex, { force: true });
  }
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
    for (let tries = 0; tries < 100 && !taken; tries++) {
      try {
        fs.linkSync(tmp, file);
        taken = true;
      } catch {
        const holder = readLock(file);
        if (holder && !stale(holder)) throw new Error(`Another release is running: ${holder.what}. Wait for it to finish, or stop it from the Ship card.`);
        if (!takeOver(file, holder?.token ?? "", tmp)) sleepMs(20);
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
