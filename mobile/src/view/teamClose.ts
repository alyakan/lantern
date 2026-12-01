/** Closing a team's chat from the phone: what the question says, and what the person agrees to lose by saying yes. */
import type { RemoteAgreed } from "../protocol/generated/RemoteAgreed";
import type { RemoteChat } from "../protocol/generated/RemoteChat";
import type { RemoteCloseCheck } from "../protocol/generated/RemoteCloseCheck";

/** A team's agent, or its Lead (which closes with every agent). */
export type TeamKind = "agent" | "lead";

/** Whether a chat is a team's, and which part: an agent (it has a Lead), or the Lead (its workflow is Team); null for any other chat. */
export function teamKindOf(chat: Pick<RemoteChat, "workflow" | "lead"> | undefined): TeamKind | null {
  if (!chat) return null;
  if (chat.lead) return "agent";
  return chat.workflow === "team" ? "lead" : null;
}

/** "3 uncommitted files and 2 commits that aren't merged"; null when nothing is lost. */
export function lostWords(uncommitted: number, commits: number): string | null {
  const files = uncommitted > 0 ? `${uncommitted} uncommitted file${uncommitted === 1 ? "" : "s"}` : null;
  const merged = commits > 0 ? (commits === 1 ? "1 commit that isn't merged" : `${commits} commits that aren't merged`) : null;
  const both = [files, merged].filter(Boolean).join(" and ");
  return both || null;
}

export interface TeamCloseQuestion {
  heading: string;
  body: string;
  /** What is thrown away, in words, when anything is. */
  lost: string | null;
  /** The button that closes it. */
  yes: string;
}

/**
 * The question, as the Mac's sidebar asks it: an agent is stopped, its worktree and branch removed and its Lead told; a Lead
 * closes with each of its agents. What would be thrown away is said, and the button says it is thrown away.
 */
export function teamCloseQuestion(kind: TeamKind, title: string, check: RemoteCloseCheck): TeamCloseQuestion {
  const uncommitted = check.agents.reduce((n, a) => n + a.uncommitted, 0);
  const commits = check.agents.reduce((n, a) => n + a.unmerged_commits, 0);
  const lost = lostWords(uncommitted, commits);
  if (kind === "agent") {
    const own = check.agents[0]?.worktree ?? true;
    const body = own ? `“${title}” stops, its worktree and branch are removed, and its Lead is told.` : `“${title}” stops and its Lead is told. It works in its Lead's folder, so nothing is removed.`;
    return { heading: "Close this agent?", body, lost: lost && `It has ${lost}. Closing it throws that away for good.`, yes: lost ? "Discard work and close" : "Close agent" };
  }
  const n = check.agents.length;
  const body = n === 0 ? `“${title}” closes on your Mac too. Its conversation stays in History there.` : `“${title}” and its ${n === 1 ? "agent" : `${n} agents`} close on your Mac. Each agent's worktree and branch are removed.`;
  return { heading: "Close this team?", body, lost: lost && `${n === 1 ? "It has" : "Between them they have"} ${lost}. Closing the team throws that away for good.`, yes: lost ? "Discard work and close team" : "Close team" };
}

/** What saying yes agrees to lose, agent by agent: exactly what the question showed. */
export function agreedOf(check: RemoteCloseCheck): Record<string, RemoteAgreed> {
  return Object.fromEntries(check.agents.map((a) => [a.slot, { uncommitted: a.uncommitted, unmerged_commits: a.unmerged_commits }]));
}
