/**
 * A message for a working chat goes to the agent at once, as a phone's does: Claude Code reads it after the step it is on,
 * or, when its reply ends first, takes it up as a turn of its own. These are the cases where it waits for the turn to end.
 */
import { CLAUDE, isGateway } from "./provider";

/** Whether `provider` runs on Claude Code (on Anthropic, or on an endpoint of the user's). */
export const steers = (provider: string): boolean => provider === CLAUDE || isGateway(provider);

export function heldMidTurn({ switching, planPaused, provider }: {
  /** A change to the chat's Permissions, Workflow or model waits for it: the restart would take the message with it. */
  switching: boolean;
  /** Paused at the plan's limit: what is queued goes with Resume. */
  planPaused: boolean;
  provider: string;
}): boolean {
  // Codex and Gemini queue a message sent mid-turn behind the turn, and drop that queue on Stop (see
  // provider/codex_session.rs, gemini_session.rs): held here instead, where Stop gives it back.
  return switching || planPaused || !steers(provider);
}

/** A slash command isn't a remark to the turn that runs: it is a turn of its own, and /clear and /compact restart it. */
export const waitsForTurnEnd = (text: string): boolean => /^\/[\w:.-]+(\s|$)/.test(text);
