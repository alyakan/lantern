#!/usr/bin/env node
// Bumps Lantern's version in the five files a release carries it in: node scripts/release/bump-version.mjs 0.1.66
// Run from the repo root (or a worktree of it). It refuses anything but a higher version.
// CI runs it with --ci, in its own checkout only (nothing is committed): the repository's files keep the version of the last
// version PR, and every build writes the number it was made for into them. There the same version is accepted (a tag pushed
// after an old-style version PR already has it) and nothing is changed; a lower one is still refused.
import fs from "node:fs";

const ci = process.argv.includes("--ci");
const next = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!/^\d+\.\d+\.\d+$/.test(next ?? "")) {
  console.error("usage: bump-version.mjs <x.y.z> [--ci]");
  process.exit(1);
}
const read = (f) => fs.readFileSync(f, "utf8");
const current = JSON.parse(read("package.json")).version;
const n = (v) => v.split(".").map(Number);
const [a, b] = [n(current), n(next)];
if (ci && next === current) {
  console.log(`${current} is already the version in the files`);
  process.exit(0);
}
if (!(b[0] > a[0] || (b[0] === a[0] && (b[1] > a[1] || (b[1] === a[1] && b[2] > a[2]))))) {
  console.error(`${next} is not higher than ${current}`);
  process.exit(1);
}
const replace = (file, from, to) => {
  const s = read(file);
  const found = s.split(from).length - 1;
  if (found !== 1) throw new Error(`${file}: expected one ${JSON.stringify(from)}, found ${found}`);
  fs.writeFileSync(file, s.replace(from, () => to));
};
replace("package.json", `"version": "${current}"`, `"version": "${next}"`);
replace("src-tauri/tauri.conf.json", `"version": "${current}"`, `"version": "${next}"`);
replace("src-tauri/Cargo.toml", `name = "lantern"\nversion = "${current}"`, `name = "lantern"\nversion = "${next}"`);
replace("src-tauri/Cargo.lock", `name = "lantern"\nversion = "${current}"`, `name = "lantern"\nversion = "${next}"`);
// package-lock.json names the version twice: at the top and under packages[""] (indented deeper).
replace("package-lock.json", `"name": "lantern",\n  "version": "${current}"`, `"name": "lantern",\n  "version": "${next}"`);
replace("package-lock.json", `"name": "lantern",\n      "version": "${current}"`, `"name": "lantern",\n      "version": "${next}"`);
console.log(`${current} -> ${next} in package.json, package-lock.json, Cargo.toml, Cargo.lock, tauri.conf.json`);
