// "Shape it live": the Variations card's input and answer (see src-tauri/src/shape.rs, which checks the answer again).

/** The name the Mac gives the card for show_variations (like "Approval"): never a real tool, so no rule can answer it. */
export const VARIATIONS_TOOL = "Variations";
/** The card for show_knobs. */
export const KNOBS_TOOL = "Knobs";

export interface Variation {
  label: string;
  note: string;
  width: number;
  height: number;
}

export interface VariationsInput {
  title: string;
  variations: Variation[];
}

/** What a Variations card shows, or null when its input isn't one (2 to 4 versions, each with a label). */
export function variationsOf(input: unknown): VariationsInput | null {
  if (!input || typeof input !== "object") return null;
  const o = input as { title?: unknown; variations?: unknown };
  if (typeof o.title !== "string" || !Array.isArray(o.variations) || o.variations.length < 2 || o.variations.length > 4) return null;
  const variations: Variation[] = [];
  for (const v of o.variations) {
    if (!v || typeof v !== "object" || typeof (v as { label?: unknown }).label !== "string") return null;
    const { label, note, width, height } = v as { label: string; note?: unknown; width?: unknown; height?: unknown };
    variations.push({ label, note: typeof note === "string" ? note : "", width: typeof width === "number" ? width : 0, height: typeof height === "number" ? height : 0 });
  }
  return { title: o.title, variations };
}

/** A spot on one picture: which one, and where on it (0 to 1 from its top left). */
export interface TapPoint {
  variation: number;
  x: number;
  y: number;
}

/**
 * Where a tap at (clientX, clientY) lands on a picture drawn in `rect` (its box on screen, with the picture filling it), as 0 to
 * 1 from the top left; null for a tap outside it.
 */
export function tapPoint(rect: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number): { x: number; y: number } | null {
  if (!(rect.width > 0 && rect.height > 0) || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

export type VariationsChoice = "use" | "mix" | "none";

/** The card's answer as Lantern's helper reads it (the note and the point are left out when there are none). */
export function variationsAnswer(choice: VariationsChoice, index: number | null, note: string, point: TapPoint | null): string {
  const answer: Record<string, unknown> = { choice };
  if (choice === "use" && index !== null) answer.index = index;
  if (note.trim()) answer.note = note.trim();
  if (point) answer.point = point;
  return JSON.stringify(answer);
}

/** What a saved answer says, for the card's line once it is answered: "You picked B", "You asked for a mix", "You picked none of these". */
export function answerWords(saved: string | undefined, labels: string[]): string {
  if (!saved) return "Answered";
  try {
    const a = JSON.parse(saved) as { choice?: string; index?: number };
    if (a.choice === "use" && typeof a.index === "number" && labels[a.index] !== undefined) return `You picked ${labels[a.index]}`;
    if (a.choice === "mix") return "You asked for a mix";
    if (a.choice === "none") return "You picked none of these";
    if (a.choice === "keep") return "You kept the knobs";
  } catch {
    // Not one of ours: said plainly.
  }
  return "Answered";
}

/** One knob of a Knobs card: its name, its range, where it started and where it is. */
export interface Knob {
  id: string;
  kind: string;
  min: number;
  max: number;
  default: number;
  value: number;
}

export interface KnobsInput {
  title: string;
  app: string;
  tweaks: Knob[];
}

/** What a Knobs card shows, or null when its input isn't one. A knob with no real range is left out; a value is held in its range. */
export function knobsOf(input: unknown): KnobsInput | null {
  if (!input || typeof input !== "object") return null;
  const o = input as { title?: unknown; app?: unknown; tweaks?: unknown };
  if (typeof o.title !== "string" || typeof o.app !== "string" || !Array.isArray(o.tweaks)) return null;
  const tweaks: Knob[] = [];
  for (const t of o.tweaks) {
    if (!t || typeof t !== "object") continue;
    const k = t as Record<string, unknown>;
    const { min, max, value } = k;
    if (typeof k.id !== "string" || typeof min !== "number" || typeof max !== "number" || typeof value !== "number" || typeof k.default !== "number") continue;
    if (![min, max, value, k.default].every(Number.isFinite) || !(max > min)) continue;
    tweaks.push({ id: k.id, kind: typeof k.kind === "string" ? k.kind : "number", min, max, default: k.default, value: Math.min(max, Math.max(min, value)) });
  }
  return tweaks.length ? { title: o.title, app: o.app, tweaks } : null;
}

/** How fine a knob's slider moves: whole numbers over a wide range, hundredths over a narrow one. */
export function knobStep(range: { min: number; max: number }): number {
  return range.max - range.min > 2 ? 1 : 0.01;
}

/** A knob's value as the card writes it, with as many decimals as its step. */
export function knobShown(range: { min: number; max: number }, value: number): string {
  return value.toFixed(knobStep(range) === 1 ? 0 : 2);
}

/** Keep, as Lantern's helper reads it. It carries no values: Lantern asks the app where each knob is. */
export const KEEP_ANSWER = JSON.stringify({ choice: "keep" });
