// The release lock for Node scripts (draft.mjs publish): the same file, in the same key=value format, as lock.sh and the Ship card
// (src-tauri/src/ship/lock.rs). See lock.sh for how it works. Only one release runs at a time in a repository.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// No git started from here runs the repository's own fsmonitor or hooks (what Lantern gives the git it starts: ship/gitsafe.rs).
Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null" });

export const LOCK_FILE_NAME = "lantern-release.lock";
const MAX_AGE_SECONDS = Number(process.env.LANTERN_RELEASE_LOCK_MAX_AGE ?? 21600);

export function lockPath(repoDir = ".") {
  const r = spawnSync("git", ["-C", repoDir, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const dir = r.stdout.trim();
  return path.join(path.isAbsolute(dir) ? dir : path.join(repoDir, dir), LOCK_FILE_NAME);
}

/** A lock's lines (key=value); null when there is no token or no process id (not a lock). */
export function parseLock(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  const pid = Number(out.pid);
  return out.token && out.pid !== undefined && Number.isInteger(pid) && pid >= 0 ? { token: out.token, pid, what: out.what ?? "", since: Number(out.since ?? 0) } : null;
}

export function readLock(file) {
  try {
    return parseLock(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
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

const TAKEOVER_STALE_SECONDS = 60;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Who a file is, for "is it still the one I looked at": the token, process and time of a lock (`token:pid:since`: a hand-off rewrites a
 * lock with the same token and another process, which is not the file that was read as stale); `?` and a digest of what it says for a file
 * that isn't one; null when there is no file. Two reads that give the same answer are the same file.
 */
export function identity(file) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (e) {
    return e.code === "ENOENT" ? null : "?unreadable";
  }
  const lock = parseLock(bytes.toString("utf8"));
  return lock ? `${lock.token}:${lock.pid}:${lock.since}` : `?${crypto.createHash("sha1").update(bytes).digest("hex").slice(0, 16)}`;
}

/** Moves `file` away and deletes it, only if it is the file that was looked at (`seen`); anything else is linked back as it was. */
function removeIfSame(file, seen) {
  const moved = `${file}.stale.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.renameSync(file, moved);
  } catch {
    return false; // Gone already.
  }
  const same = identity(moved) === seen;
  if (!same) {
    try {
      fs.linkSync(moved, file);
    } catch {}
  }
  fs.rmSync(moved, { force: true });
  return same;
}

/**
 * Takes a stale lock out of the way, for one taker at a time (`seen` is the identity of the file read as stale: a file that exists, and
 * is a dead holder's lock or isn't a lock at all). A lock that is missing is never taken over: the caller links its own again (a taker
 * that moved a file away on the strength of having read none could move a live lock that was linked since).
 *
 * Two takers that both read the same stale lock must not both remove it: the first would link its own lock and the second would then
 * delete that one, and both would hold the lock. So taking over is done under a second lock of its own (`<lock>.takeover`), made by
 * linking a file written for it alone (whole or not at all; its time is when it was made). Whoever holds it looks at the lock once
 * more and leaves it alone unless it is still the file read as stale, then moves it away (atomic) and checks it was that one. A takeover
 * lock left by a taker that died (its process gone, or a minute old) is cleared by the same rule. Returns true when it took its turn
 * (look again), false when another taker is at it (wait a moment). Same as lock.sh and src-tauri/src/ship/lock.rs.
 */
export function takeOver(file, seen) {
  const mutex = `${file}.takeover`;
  const mine = crypto.randomBytes(16).toString("hex");
  const fresh = `${file}.takeover-new.${process.pid}.${mine.slice(0, 8)}`;
  fs.writeFileSync(fresh, `token=${mine}\npid=${process.pid}\nwhat=taking over a release lock\nsince=${Math.floor(Date.now() / 1000)}\n`);
  let linked = true;
  try {
    fs.linkSync(fresh, mutex);
  } catch {
    linked = false;
  }
  fs.rmSync(fresh, { force: true });
  if (!linked) {
    const id = identity(mutex);
    if (id !== null) {
      const holder = readLock(mutex);
      let dead;
      if (holder) dead = !alive(holder.pid) || Math.floor(Date.now() / 1000) - holder.since > TAKEOVER_STALE_SECONDS;
      else {
        try {
          dead = Date.now() - fs.statSync(mutex).mtimeMs > TAKEOVER_STALE_SECONDS * 1000;
        } catch {
          dead = false;
        }
      }
      if (dead) removeIfSame(mutex, id);
    }
    return false;
  }
  try {
    if (identity(file) === seen) removeIfSame(file, seen);
    return true;
  } finally {
    if (readLock(mutex)?.token === mine) fs.rmSync(mutex, { force: true });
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
        // No file: it was released since the link failed. Nothing to take over: link again.
        const seen = identity(file);
        if (seen === null) continue;
        const holder = readLock(file);
        if (holder && !stale(holder)) throw new Error(`Another release is running: ${holder.what}. Wait for it to finish, or stop it from the Ship card.`);
        if (!takeOver(file, seen)) sleepMs(20);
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
