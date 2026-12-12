/** What a phone may choose for a chat (Ask or Auto, and which preset of models), in words. */
import type { Controls } from "../protocol/generated/Controls";
import type { RemoteAccount } from "../protocol/generated/RemoteAccount";
import type { RemoteChat } from "../protocol/generated/RemoteChat";
import type { RemotePermissions } from "../protocol/generated/RemotePermissions";
import type { RemoteProjectRun } from "../protocol/generated/RemoteProjectRun";
import type { RemoteProvider } from "../protocol/generated/RemoteProvider";
import type { RemoteWorkflow } from "../protocol/generated/RemoteWorkflow";

export const MODES: { value: RemotePermissions; label: string; hint: string }[] = [
  { value: "ask", label: "Ask", hint: "Edits apply; commands and other actions ask you first" },
  { value: "auto", label: "Auto", hint: "A classifier approves most actions; you're rarely asked" },
];

/** What a phone may put a chat on: Chat or Step by step (a team is started and led on the Mac). */
export const WORKFLOWS: { value: Exclude<RemoteWorkflow, "team">; label: string; hint: string }[] = [
  { value: "chat", label: "Chat", hint: "A plain conversation: Claude works as you ask" },
  { value: "steps", label: "Step by step", hint: "One page at a time: Claude suggests whether to build, review, debug or design, and you start it" },
];

export const workflowLabel = (w: RemoteWorkflow) => (w === "team" ? "Team" : (WORKFLOWS.find((x) => x.value === w)?.label ?? w));

export const modeLabel = (m: RemotePermissions) => MODES.find((x) => x.value === m)?.label ?? m;

/** Why Auto can't be chosen, or null: the Mac's setting (Settings › Remote control) is the Mac's to turn on. */
export const AUTO_OFF_NOTE = "Turn on “Let paired phones use Auto” in Lantern's Settings, under Remote control.";

export function autoNote(controls: Controls | null): string | null {
  return controls && !controls.allow_auto ? AUTO_OFF_NOTE : null;
}

/** Where a chat may be started, when the Mac offers more than Claude Code. A Mac that is older leaves the field out: only Claude, as before. */
export const providersOf = (controls: Controls | null): RemoteProvider[] => controls?.providers ?? [];

/** What a project's new chats run on when the phone chooses nothing, as the Mac says it: the project's own entry, else the one for
 * every project without a choice of its own. Null from a Mac that doesn't say (an older one). */
export function projectRun(controls: Controls | null, folder: string | null): RemoteProjectRun | null {
  const runs = controls?.runs ?? [];
  return (folder ? runs.find((r) => r.folder === folder) : undefined) ?? runs.find((r) => r.folder === null) ?? null;
}

/** A provider's name by its id, as the Mac lists it ("claude" is Claude). */
export function providerName(controls: Controls | null, id: string): string {
  return providersOf(controls).find((p) => p.id === id)?.name ?? (id === "claude" ? "Claude" : id);
}

/**
 * What a project runs on, in place of "the project's own": its model or preset ("Opus 5.5", "Max"), after where it runs when that
 * isn't Claude ("Codex · gpt-5"). Null when the Mac doesn't say.
 */
export function projectRunLabel(controls: Controls | null, folder: string | null): string | null {
  const run = projectRun(controls, folder);
  if (!run) return null;
  const where = run.provider === "claude" ? null : providerName(controls, run.provider);
  return [where, run.model].filter(Boolean).join(" · ") || "Claude";
}

/** The Claude accounts a chat may run on besides the default login (a Mac with none, or an older one, leaves the field out). */
export const accountsOf = (controls: Controls | null): RemoteAccount[] => controls?.accounts ?? [];

/** An account's name by its id; null for the default login, and for an account the Mac no longer lists. */
export function accountName(controls: Controls | null, id: string | null | undefined): string | null {
  return id ? (accountsOf(controls).find((a) => a.id === id)?.name ?? null) : null;
}

/** Why Auto can't be chosen on a provider that has none, or null. */
export const noAutoOn = (provider: string): string => `${provider} has no Auto mode: it asks before it acts.`;

/** A preset's name by its id; the id itself when the Mac no longer lists it (a preset deleted since). */
export function presetName(controls: Controls | null, id: string): string {
  return controls?.presets.find((p) => p.id === id)?.name ?? id;
}

/** Why a chat can't be switched now, or null: switching restarts its claude, so only a chat doing nothing may be. */
export function whyNotNow(chat: RemoteChat | undefined): string | null {
  switch (chat?.status) {
    case "idle":
      return null;
    case "working":
    case "needs_you":
      return "The agent is busy in this chat. Change it once it has finished.";
    case "asleep":
      return "This chat is asleep. Wake it first.";
    case "ended":
      return "This chat has stopped.";
    default:
      return "This chat isn't open on your Mac.";
  }
}
