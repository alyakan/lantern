/** What the Ship card says, worked out from what the Mac sent. Nothing here runs anything: it only words and orders. */
import type { ShipAction, ShipCard, ShipProposal, ShipRunCard, ShipStatus, ShipStepState, ShipWhich } from "../types";

export const WHICH_LABEL: Record<ShipWhich, string> = { both: "Ship both", mac: "Mac only", phone: "TestFlight only" };

/** Which of the two a change needs, as a short tag. */
export function needsTag(needs: { mac: boolean; phone: boolean }): string | null {
  if (needs.mac && needs.phone) return "Mac + phone";
  if (needs.mac) return "Mac";
  if (needs.phone) return "Phone";
  return null;
}

/** "Mac 0.1.191 + TestFlight 143": what a release is made of, for a version and a build (either may be absent). */
export function headline(version: string | null, build: number | null): string {
  const parts = [version ? `Mac ${version}` : null, build != null ? `TestFlight ${build}` : null].filter(Boolean);
  return parts.join(" + ");
}

/** The headline for what is on main, by which parts it needs. */
export function nextHeadline(status: ShipStatus): string {
  return headline(status.needs.mac ? status.nextVersion : null, status.needs.phone ? status.nextBuild : null) || "Nothing to release";
}

/** Why both, or only one, is needed: one sentence. */
export function whyLine(status: ShipStatus): string | null {
  const { mac, phone } = status.needs;
  if (mac && phone) return "Both are needed: the phone uses something new on the Mac.";
  if (mac) return "Only the Mac changed.";
  if (phone) return "Only the phone app changed, so only TestFlight is needed.";
  return null;
}

/** What the card is called while a run goes: "Shipping Mac 0.1.191 + TestFlight 143". */
export function runTitle(run: ShipRunCard): string {
  const what = headline(run.version, run.build);
  switch (run.action) {
    case "ship":
      return `Shipping ${what}`;
    case "publish":
      return `Publishing ${run.version ?? "the release"}`;
    case "install":
      return `Installing ${run.version ?? "the release"}`;
    case "rollback":
      return `Rolling back from ${run.version ?? "the release"}`;
  }
}

export function runDoneTitle(run: ShipRunCard): string {
  const what = headline(run.version, run.build);
  switch (run.action) {
    case "ship":
      return `${what} is ready`;
    case "publish":
      return `${run.version ?? "The release"} is published`;
    case "install":
      return `${run.version ?? "The release"} is installing`;
    case "rollback":
      return "Rolled back";
  }
}

/** Seconds as 2:10 (or 1:02:10). */
export function clock(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

export const STATE_WORD: Record<ShipStepState, string> = { waiting: "Waiting", running: "Running", done: "Done", failed: "Failed", skipped: "Not run" };

/** The proposal a button starts: the Ship buttons in the order the card offers them, the recommended one first. */
export function shipChoices(card: ShipCard): { proposal: ShipProposal; primary: boolean }[] {
  const order: ShipWhich[] = ["both", "mac", "phone"];
  const byWhich = new Map(card.ship.map((p) => [p.which, p] as const));
  const list = order.map((w) => byWhich.get(w)).filter((p): p is ShipProposal => !!p);
  const first = list.find((p) => p.which === card.recommended) ?? list[0];
  // The recommended one leads; the others follow in their usual order.
  return [...(first ? [first] : []), ...list.filter((p) => p !== first)].map((proposal) => ({ proposal, primary: proposal === first }));
}

/** The words on a proposal's button. */
export function proposalButton(p: ShipProposal): string {
  switch (p.action) {
    case "ship":
      return WHICH_LABEL[p.which ?? "both"];
    case "publish":
      return "Publish";
    case "install":
      return "Install & restart";
    case "rollback":
      return `Roll back to ${p.version ?? "the one before"}`;
  }
}

/** What the confirm says is about to happen, in plain words, before the exact commands. */
export function confirmLine(p: ShipProposal, prev: string | null): string {
  switch (p.action) {
    case "ship":
      return `Lantern will ship ${headline(p.version, p.build)}. No Claude turn runs: only the commands below.`;
    case "publish":
      return `Lantern will publish ${p.version} as the release people get. It is the draft that is already built: nothing is rebuilt.`;
    case "install":
      return `Lantern will download ${p.version}, check it, then quit and open again. Your open chats come back.`;
    case "rollback":
      return `Lantern will hold back ${p.version} so people who haven't updated are offered ${prev ?? "the one before"}, and put ${prev ?? "that one"} back on this Mac. Anyone who already updated stays on ${p.version} until a newer one ships.`;
  }
}

/** The action a card tells the user is possible next, when a run has just finished well. */
export function nextAfter(run: ShipRunCard, card: ShipCard): ShipAction[] {
  if (run.view.state !== "done") return [];
  if (run.action === "ship") return [card.publish ? "publish" : null, card.install ? "install" : null].filter((a): a is ShipAction => !!a);
  if (run.action === "publish") return card.install ? ["install"] : [];
  return [];
}

/** A github.com link and nothing else: a link the Mac sent is data from the network. */
export function githubLink(url: string | null | undefined): string | null {
  return url && /^https:\/\/github\.com\/[^\s]*$/.test(url) ? url : null;
}
