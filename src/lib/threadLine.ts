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

/**
 * Whether a line reads as words. A command, a path or an environment assignment doesn't: "cargo clippy --manifest-path
 * src-tauri/Cargo.toml", "PATH=/Users/…/bin npx vitest", "/private/tmp/x.sh", "ls | wc -l".
 */
export function isPlainLine(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  if (text.includes("&&") || text.includes("||") || text.includes(" | ") || text.includes("$(") || text.includes("`")) return false;
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^["'()[\],;:]+|["'()[\],;:]+$/g, "");
    if (token.startsWith("--") && token.length > 2) return false;
    if (token.length === 2 && token.startsWith("-") && /[A-Za-z]/.test(token[1])) return false;
    // NAME=value
    const eq = token.indexOf("=");
    if (eq > 0 && /^[A-Z0-9_]+$/.test(token.slice(0, eq))) return false;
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
