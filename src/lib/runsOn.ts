import type { Account, Capabilities } from "../types";

/** A provider to choose among, as the model menu lists it. */
export interface ProviderOption {
  id: string;
  name: string;
  capabilities: Capabilities;
}

/** The agent CLIs a chat can run on, and how to change it: a new chat starts again there, a started one goes on there. */
export interface ProviderChoice {
  options: ProviderOption[];
  chosen: string;
  onChoose: (id: string) => void;
}

/** Whose Claude login a chat runs on ("" is the default one), once accounts have been added (Settings → Accounts). */
export interface AccountChoice {
  list: Account[];
  chosen: string;
  onChoose: (id: string) => void;
  /** The chat has been going: moving it restarts it on the same conversation, which the new account reads again from the start. */
  started?: boolean;
  /** How many threads it has: they go with it. */
  threads?: number;
  /** They are on their way to the account chosen last. */
  moving?: boolean;
}

/** What a provider lacks that Claude Code has, in a few words ("No auto mode, advisor or skills"); empty when it has it all. */
export function lacks(c: Capabilities): string {
  const missing = [!c.supports_auto_mode && "auto mode", !c.supports_advisor && "advisor", !c.supports_skills && "skills", !c.reports_cost_usd && "dollar cost"].filter(Boolean) as string[];
  if (missing.length === 0) return "";
  return `No ${missing.length > 1 ? `${missing.slice(0, -1).join(", ")} or ${missing[missing.length - 1]}` : missing[0]}`;
}

/** The accounts to pick from, the default login first. */
export const accountOptions = (accounts: Account[]) => [{ id: "", name: "Default login" }, ...accounts.map((a) => ({ id: a.id, name: a.name }))];

/** What moving a chat to another account does; nothing to say of one that hasn't started. */
export function moveNote({ started, threads = 0 }: Pick<AccountChoice, "started" | "threads">): string | undefined {
  if (threads > 0) return `${threads === 1 ? "Its thread moves with it" : `Its ${threads} threads move with it`}, each on the same conversation. One that is busy moves as soon as it's done. The other account reads each history again, so the next replies use more of its limit.`;
  return started ? "Moving it restarts the chat on the same conversation. The other account reads the whole history again, so the next reply uses more of its limit." : undefined;
}
