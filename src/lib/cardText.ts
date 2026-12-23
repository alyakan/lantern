import { BASH_KEYS } from "./permissionRules";
import { CLAUDE, providerName } from "./provider";
import { readQuestions } from "./questions";
import { KNOBS_TOOL, knobsOf, VARIATIONS_TOOL, variationsOf } from "./shape";

// What Copy on a question or approval card gives: its words as plain text, in the order they are read, everything in full.
// The phone gives the same for the same request (CardText.swift); cardText.examples.json is read by both sides' tests.
// Words and commands are copied exactly as they were sent: nothing added to them, nothing unmarked, no line break lost.

type Fields = Record<string, unknown>;

const lines = (parts: string[]) => parts.filter((p) => p !== "").join("\n");
const item = (label: string, about: string) => (about ? `- ${label}: ${about}` : `- ${label}`);

/** A value as its field's line shows it: words as they are, anything else as compact JSON with its keys in order. */
function written(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  const sorted = (_: string, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Fields).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return JSON.stringify(value, sorted);
}

/** A tool's request: what Claude wants, then the command, path or address in full, or every field it was given. */
function toolText(tool: string, input: Fields): string {
  const head = `Claude wants to ${tool === "Bash" ? "run" : `use ${tool}`}`;
  const main = ["command", "file_path", "notebook_path", "url", "query"].map((k) => input[k]).find((v): v is string => typeof v === "string");
  // A command's own line, only on a request shaped as Bash's own, as the card shows it.
  const about = tool === "Bash" && typeof input.description === "string" && Object.keys(input).every((k) => BASH_KEYS.includes(k)) ? input.description : "";
  if (main !== undefined) return lines([head, main, about]);
  const fields = Object.keys(input)
    .sort()
    .map((k) => [k, written(input[k])])
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}: ${v}`);
  return lines([head, ...fields]);
}

/** Another agent's request, as its card lays it out. */
function providerText(tool: string, input: Fields, provider: string): string {
  const text = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const warnings = Array.isArray(input.warnings) ? input.warnings.filter((w): w is string => typeof w === "string") : [];
  return lines([
    `Allow ${tool}?`,
    text("action"),
    text("command") || text("file_path") || text("permissions"),
    text("cwd") && `Runs in: ${text("cwd")}`,
    text("network") && `Network: ${text("network")}`,
    text("description") && `${providerName(provider)} says, and Lantern doesn't check: ${text("description")}`,
    ...warnings.map((w) => `⚠ ${w}`),
  ]);
}

export function cardText(tool: string, input: unknown, provider?: string): string {
  const o = (input && typeof input === "object" ? input : {}) as Fields;
  const text = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
  if (tool === "AskUserQuestion")
    return readQuestions(input)
      .map((q) => lines([q.question, ...q.options.map((x) => item(x.label, x.description))]))
      .join("\n\n");
  if (provider && provider !== CLAUDE) return providerText(tool, o, provider);
  switch (tool) {
    case "Approval":
      return lines([text("action").trim() || "(no action named)", text("details") || text("reason")]);
    case "ExitPlanMode":
      return lines(["Claude's plan", text("plan")]);
    case "Reproduce":
      return lines(["Reproduce the bug", text("steps")]);
    case VARIATIONS_TOOL: {
      const view = variationsOf(input);
      return lines(["Pick a version", ...(view ? [view.title, ...view.variations.map((v) => item(v.label, v.note))] : [])]);
    }
    case KNOBS_TOOL: {
      const view = knobsOf(input);
      return view ? lines([`Tune ${view.app}`, view.instructions, ...(view.animations ?? []).map((a) => item(a.name, a.watch))]) : "Tune the app";
    }
    default:
      return toolText(tool, o);
  }
}
