import type { Flavour } from "./flavour";
import type { Heading, StepPage } from "./steps";

/** A stage of a flavour's flow, named in the header: the page kinds that belong to it. */
export interface Phase {
  name: string;
  kinds: Heading["kind"][];
  /** Cards: the decks (by name, lower case) that belong to it. */
  decks?: string[];
}

/** The stages each flavour goes through, in order. */
export const PHASES: Record<Flavour, Phase[]> = {
  build: [
    { name: "Frame", kinds: ["frame"] },
    { name: "Plan", kinds: ["plan", "plan-complete"] },
    { name: "Build", kinds: ["step", "plan-update", "fix"] },
    { name: "Done", kinds: ["done"] },
  ],
  debug: [
    { name: "Frame", kinds: ["frame"] },
    { name: "Evidence", kinds: ["evidence"] },
    { name: "Fix", kinds: ["fix", "step"] },
    { name: "Done", kinds: ["done"] },
  ],
  review: [
    { name: "Frame", kinds: ["frame"] },
    { name: "Files", kinds: ["file"] },
    { name: "Summary", kinds: ["summary"] },
  ],
  architecture: [
    { name: "Frame", kinds: ["frame"] },
    { name: "Overview", kinds: ["overview"] },
    { name: "Parts", kinds: ["part"] },
    { name: "Summary", kinds: ["summary"] },
  ],
};

/** The stages of a chat written in Cards: a deck per stage, then its end. */
export const CARD_PHASES: Record<Flavour, Phase[]> = {
  build: [
    { name: "Plan", kinds: [], decks: ["plan"] },
    { name: "Build", kinds: [], decks: ["built"] },
    { name: "Done", kinds: ["done"] },
  ],
  debug: [
    { name: "Hypotheses", kinds: [], decks: ["hypotheses"] },
    { name: "Evidence", kinds: [], decks: ["evidence"] },
    { name: "Fix", kinds: [], decks: ["fix"] },
    { name: "Done", kinds: ["done"] },
  ],
  review: [
    { name: "Findings", kinds: [], decks: ["findings"] },
    { name: "Summary", kinds: ["summary"] },
  ],
  architecture: [
    { name: "Design", kinds: ["overview"], decks: ["design"] },
    { name: "Summary", kinds: ["summary"] },
  ],
};

/** The stages to show: Cards' when the chat has a deck, else the pages' of a chat from before Cards. */
export const phasesFor = (flavour: Flavour, pages: StepPage[]): Phase[] => (pages.some((p) => p.heading?.kind === "deck") ? CARD_PHASES : PHASES)[flavour];

const inPhase = (phase: Phase, h: Heading | null) => !!h && (phase.kinds.includes(h.kind) || (h.kind === "deck" && !!phase.decks?.includes((h.deck ?? "").toLowerCase())));

/**
 * Which stage each page is in. A page that isn't one of the flavour's headings (a suggestion, a reply Claude gave no
 * heading) stays in the stage before it, or the first.
 */
export function phasesOf(flavour: Flavour, pages: StepPage[]): number[] {
  const phases = phasesFor(flavour, pages);
  let at = 0;
  return pages.map((p) => {
    const found = phases.findIndex((phase) => inPhase(phase, p.heading));
    if (found >= 0) at = found;
    return at;
  });
}
