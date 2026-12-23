import { categoryOf, type Category } from "./activity";
import type { ToolItem } from "../store";

/**
 * What a thread's row says it is doing: in words, never a shell command or a path. The same rule as the phone's Threads sheet
 * (apple/LanternKit/Sources/LanternView/ThreadLine.swift): its checklist's step, else the tool it is in as a verb.
 */

/** What a tool's step is called when it has to be said in words: Bash is "Running a command", not "cargo clippy --manifest-path …". */
const VERB: Record<Category, string> = {
  read: "Reading files",
  search: "Searching the code",
  run: "Running a command",
  skill: "Using a skill",
  agent: "Working with a helper",
  advisor: "Asking the advisor",
  web: "Looking something up",
  edit: "Editing code",
  plan: "Planning",
  reproduce: "Waiting for you to reproduce",
  approval: "Waiting for your approval",
  network: "Reading the network capture",
  storage: "Checking disk space",
  mcp: "Using a tool",
  other: "Working",
};

/** A tool step, said in words. */
export function toolVerb(tool: Pick<ToolItem, "name">): string {
  if (tool.name === "TodoWrite") return VERB.plan;
  return VERB[categoryOf(tool as ToolItem)];
}

/** Words a command begins with, which a sentence in lower case never does at its start. */
const COMMAND_WORDS = new Set([
  "git", "echo", "npm", "npx", "yarn", "pnpm", "cargo", "cd", "ls", "cat", "curl", "wget", "ssh", "scp", "rm", "mv", "cp", "sudo",
  "docker", "kubectl", "python", "python3", "node", "swift", "xcodebuild", "xcrun", "xcodegen", "brew", "sed", "awk", "grep", "rg",
  "bash", "sh", "zsh", "export", "chmod", "mkdir", "tar", "gh", "pip", "printf", "osascript", "sleep", "pkill", "killall", "tee",
  "xargs", "tail", "mysql", "psql", "redis-cli", "openssl", "security",
]);

/**
 * Whether a line reads as words. A command, a path, a flag or an assignment doesn't: "cargo clippy --manifest-path
 * src-tauri/Cargo.toml", "PATH=/Users/…/bin npx vitest", "/private/tmp/x.sh", "ls | wc -l", "git push origin main", "-pSECRET",
 * "token=abc".
 */
export function isPlainLine(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  if (text.includes("&&") || text.includes("||") || text.includes(" | ") || text.includes("$(") || text.includes("`")) return false;
  const tokens = text.split(/\s+/).map((raw) => raw.replace(/^["'()[\],;:]+|["'()[\],;:]+$/g, ""));
  if (/^[a-z]/.test(tokens[0]) && COMMAND_WORDS.has(tokens[0])) return false;
  for (const token of tokens) {
    // A flag: "--manifest-path", "-n", "-pSECRET". A dash and a digit or symbol ("-5", "- item") is not one.
    if (/^-[A-Za-z-]/.test(token)) return false;
    // name=value, whatever the case of the name.
    if (token.indexOf("=") > 0) return false;
    if (token.includes("/")) {
      if (/^[/~.$]/.test(token)) return false;
      // src/store.ts, mobile/src/net: a path has two slashes or a file's dot; "and/or" and "yes/no" are words.
      const parts = token.split("/");
      if (parts.length - 1 >= 2 || parts[parts.length - 1].includes(".")) return false;
    }
  }
  return true;
}

/** A checklist's step when it reads as words, else null. */
export const plainStep = (step: string | null | undefined): string | null => (step && isPlainLine(step) ? step.trim() : null);

/** What a working thread does now: its checklist's step, else the tool it is in as a verb; null when it has done nothing yet. */
export const plainStepText = (current: string | null, tool: Pick<ToolItem, "name"> | null): string | null => plainStep(current) ?? (tool ? toolVerb(tool) : null);
