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

/** A value as its field's line shows it: words as they are, anything else (nothing at all included) as compact JSON with its keys in order. */
function written(value: unknown): string {
  if (typeof value === "string" && value !== "") return value;
  const sorted = (_: string, v: unknown) => (isFields(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return JSON.stringify(value, sorted) ?? "";
}

const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);

/** A field on a line of its own, "name: value"; a value of several lines starts on the next one. */
function field(name: string, value: unknown): string {
  const text = written(value);
  return text.includes("\n") ? `${name}:\n${text}` : `${name}: ${text}`;
}

/** Every field not already placed: a change's old then new, then the rest by name. A MultiEdit's edits are read out in turn. */
function rest(tool: string, input: Fields, placed: Set<string>): string[] {
  const change = ["old_string", "new_string"];
  const left = Object.keys(input)
    .filter((k) => !placed.has(k))
    .sort();
  return [...change.filter((k) => left.includes(k)), ...left.filter((k) => !change.includes(k))].flatMap((k) => {
    const value = input[k];
    if (tool === "MultiEdit" && k === "edits" && Array.isArray(value) && value.every(isFields))
      return value.map((edit, n) => lines([`edit ${n + 1} of ${value.length}:`, ...rest("", edit, new Set())]));
    return [field(k, value)];
  });
}

/** A tool's request: what Claude wants, then the command, path or address in full, then everything else it was given. */
function toolText(tool: string, input: Fields): string {
  const head = `Claude wants to ${tool === "Bash" ? "run" : `use ${tool}`}`;
  const main = ["command", "file_path", "notebook_path", "url", "query"].find((k) => typeof input[k] === "string" && input[k] !== "");
  // A command's own line shows only on a request shaped as Bash's own. On any other the card hides it, and the copy says so.
  const about = tool === "Bash" && typeof input.description === "string" ? input.description : "";
  const shaped = tool === "Bash" && Object.keys(input).every((k) => BASH_KEYS.includes(k));
  const hidden = about !== "" && !shaped && main !== undefined;
  const bare = shaped ? about : "";
  const placed = new Set([...(main ? [main] : []), ...(bare || hidden ? ["description"] : [])]);
  return lines([head, main ? (input[main] as string) : "", bare, ...rest(tool, input, placed), hidden ? "(description left out: the card doesn't show it on a request with other fields)" : ""]);
}

/** Another agent's request, as its card lays it out, then anything else it carries. */
function providerText(tool: string, input: Fields, provider: string): string {
  // `provider` and `rule_calls` are Lantern's own bookkeeping, not part of the request.
  const placed = new Set(["provider", "rule_calls"]);
  const text = (k: string) => {
    const value = input[k];
    if (typeof value !== "string" || value === "") return "";
    placed.add(k);
    return value;
  };
  const action = text("action");
  const main = text("command") || text("file_path") || text("permissions");
  const cwd = text("cwd");
  const network = text("network");
  const description = text("description");
  const given = Array.isArray(input.warnings) ? input.warnings : [];
  const warnings = given.filter((w): w is string => typeof w === "string");
  if (warnings.length > 0 && warnings.length === given.length) placed.add("warnings");
  return lines([
    `Allow ${tool}?`,
    action,
    main,
    ...rest(tool, input, placed),
    cwd && `Runs in: ${cwd}`,
    network && `Network: ${network}`,
    description && `${providerName(provider)} says, and Lantern doesn't check: ${description}`,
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
