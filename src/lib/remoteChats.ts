import type { Chats } from "../sessions";
import { PROJECT_COLORS } from "./projectColors";
import { permissionsOf, workflowOf } from "./workflow";
import { summary, type Preset } from "./preset";
import type { ProjectOpen } from "./sidebar";
import { CLAUDE, CLAUDE_CAPABILITIES, capabilitiesOf } from "./provider";
import type { CloseAgreed, ModelOption, ProviderInfo, ProviderListing } from "../types";
import { choiceName, MODEL_CHOICES, optionNames } from "./models";
import { EFFORT_LEVELS } from "./effort";

/**
 * What the window tells the backend's session hub about its open chats: the title it shows, and a chat that is asleep
 * (its claude stopped to save memory, or restored and not opened yet), with its session. Where a chat stands otherwise
 * (working, waiting on you) the hub knows from the chat's events, so it isn't sent.
 */
export interface WindowChat {
  slot: string;
  folder: string;
  title: string;
  asleep: boolean;
  session_id: string | null;
  /** "ask" or "auto"; null for a chat the store doesn't have yet. */
  permissions: "ask" | "auto" | null;
  /** The id of the preset (which models do what) it runs on. */
  preset: string | null;
  /** The colour the sidebar gives its project, "#rrggbb", so a phone shows the same. */
  color: string | null;
  /** "chat" or "steps" (Step by step); null for a chat the store doesn't have yet. */
  workflow: "chat" | "steps" | null;
  /**
   * What the chat runs, or ran, on when that isn't Claude Code (a local model on an endpoint, Codex): a name to show. A phone shows it,
   * and what is said in the chat and its title are never put to Claude for a phone's suggestions. Said only then, for a restored chat
   * that isn't open yet too.
   */
  provider?: string;
  /** The id of the Claude account it runs on, for a phone to show. Left out for the default login and for a chat not on Claude Code. */
  account?: string;
  /** A change to its settings that waits for it (made while it worked), for a phone to show. Left out when none waits. */
  pending?: WindowPending;
  /** For a team's agent: the slot of the Lead it reports to, so a phone lists it under the Lead. Left out for any other chat. */
  lead?: string;
  /** For a team's agent: the project folder its Lead is listed under (its own folder is its worktree). */
  project?: string;
  /** Its project's coordinator. Left out for any other chat. */
  coordinator?: boolean;
  /** On a Lead: it may allow its threads' harmless requests itself ("Let it answer its threads' approvals" is on). Left out otherwise. */
  answers_approvals?: boolean;
  /** A thread the user marked resolved. Left out otherwise. */
  resolved?: boolean;
  /** On a Lead: the threads it suggested that wait for the user to start or dismiss them. Left out when there are none. */
  suggestions?: { id: string; name: string; why: string }[];
}

/** A change waiting for a chat, as the hub is told it: when, in words, and what it puts the chat on. */
export interface WindowPending {
  when: "now" | "finished";
  text: string;
  permissions?: "ask" | "auto";
  workflow?: "chat" | "steps";
  preset?: string;
}

/**
 * `presetOf`: the id of the preset each chat's claude was started with. `projectColors`: each folder's colour, an index into
 * PROJECT_COLORS (see assignColors). `providerOf`: the name of what a chat runs on when that isn't Claude Code, else null.
 */
export function windowChats(chats: Chats, open: Record<string, ProjectOpen>, presetOf: Record<string, string> = {}, projectColors: Record<string, number> = {}, providerOf: (slot: string) => string | null = () => null, pendingOf: (slot: string) => WindowPending | null = () => null, accountOf: (slot: string) => string | null = () => null): WindowChat[] {
  return Object.entries(open).flatMap(([folder, project]) => {
    const told = (item: { slot: string; title: string }, team?: { lead: string }): WindowChat => {
      const s = chats.slots[item.slot];
      const provider = providerOf(item.slot);
      const pending = pendingOf(item.slot);
      const account = accountOf(item.slot);
      const agent = team ? { lead: team.lead, project: folder, ...(chats.agents[item.slot]?.resolved ? { resolved: true } : {}) } : {};
      const coordinator = !team && s?.coordinator ? { coordinator: true } : {};
      const answers = !team && s?.orchestrator && s.review.answers ? { answers_approvals: true } : {};
      const suggestions = !team && s?.suggestions.length ? { suggestions: s.suggestions.map(({ id, name, why }) => ({ id, name, why })) } : {};
      return { ...(pending ? { pending } : {}), ...(account ? { account } : {}), slot: item.slot, folder: s?.folder ?? folder, title: item.title, asleep: s?.status === "asleep", session_id: s?.sessionId ?? null, permissions: s ? permissionsOf(s) : null, preset: presetOf[item.slot] ?? null, color: PROJECT_COLORS[projectColors[folder]] ?? null, workflow: s ? workflowOf(s) : null, ...(provider ? { provider } : {}), ...agent, ...coordinator, ...answers, ...suggestions };
    };
    // A team's agents follow their Lead, each saying whose it is: a phone lists them under it, not as chats of their own.
    return project.items.flatMap((item) => [told(item), ...(item.kind === "team" ? item.agents.map((a) => told(a, { lead: item.slot })) : [])]);
  });
}

/** Where a phone may start a chat, as the backend lists it: the provider's id, name, and what it can do that the sheet needs to know. */
export interface WindowProvider {
  id: string;
  name: string;
  /** It has an Auto mode. */
  auto: boolean;
  /** The window's presets (which model does what, in Claude Code) apply to it. */
  presets: boolean;
}

/**
 * What a phone is offered to start a chat on: only a provider whose approval cards a phone can answer (Claude Code, an endpoint:
 * not one whose cards it can't), and only when there is a choice of more than one (the backend empties a list of one). `nameOf` is
 * what the window calls a provider on screen.
 */
export function windowProviders(listed: ProviderInfo[], nameOf: (id: string) => string): WindowProvider[] {
  const offered = listed.filter((l) => capabilitiesOf(l).phone_approvals);
  // Claude Code is always one of them, whether or not the list has it yet.
  const all = listed.length ? offered : [{ id: CLAUDE, capabilities: CLAUDE_CAPABILITIES }];
  return all.map((l) => ({ id: l.id, name: nameOf(l.id), auto: capabilitiesOf(l).supports_auto_mode, presets: capabilitiesOf(l).supports_advisor }));
}

/** What a project's new chats run on when a phone chooses nothing (folder null: every other project), as a phone names it. */
export interface WindowRun {
  folder: string | null;
  provider: string;
  /** The preset's name, else the model's ("Opus 5.5"); null when not known yet. */
  model: string | null;
  effort: string | null;
}

/** A Claude account a phone may put a chat on, as the backend lists it: Settings → Accounts' id and name (the default login is always there). */
export interface WindowAccount {
  id: string;
  name: string;
}

/**
 * Why a phone may not put a chat on this account, or null: none is the default login; one has to be among the window's own
 * (`ctx.accounts`, never named by the phone), and only a chat on Claude Code has one.
 */
export function checkRemoteAccount(account: unknown, providerId: string, ctx: RemoteContext): string | null {
  if (account == null) return null;
  if (typeof account !== "string" || !(ctx.accounts ?? []).some((a) => a.id === account)) return "That isn't one of your accounts.";
  if (providerId !== CLAUDE) return "An account is for a chat on Claude Code.";
  return null;
}

/** One provider's models as a phone may pick them for a chat it starts (the backend's RemoteModels). */
export interface WindowModels {
  provider: string;
  models: { value: string; name: string; effort_levels: string[] }[];
}

/**
 * Each of `providers`' models, for a phone's New chat: Claude Code's as an open Claude chat last listed them (`claude`), else the
 * short list the Model chip shows before it has, with every effort level, as the chip offers them; any other provider's as its
 * listing names them, with no effort (an endpoint has none).
 */
export function windowModels(providers: WindowProvider[], claude: ModelOption[], listed: ProviderListing[]): WindowModels[] {
  return providers.map((p) => {
    if (p.id === CLAUDE) {
      const listed = claude.filter((o) => o.value !== "default");
      const names = optionNames(listed);
      const own = listed.map((o, i) => ({ value: o.value, name: names[i], effort_levels: [...o.effort_levels] }));
      const short = MODEL_CHOICES.flatMap((c) => (c.value ? [{ value: c.value, name: choiceName(c.value, null), effort_levels: [...EFFORT_LEVELS] as string[] }] : []));
      return { provider: p.id, models: own.length ? own : short };
    }
    const models = listed.find((l) => l.id === p.id)?.models ?? [];
    return { provider: p.id, models: models.map((value) => ({ value, name: value, effort_levels: [] })) };
  });
}

/**
 * Why a phone may not start a chat on this model and effort, or null: only one the window listed for where the chat runs (`models`,
 * that provider's), with an effort its model takes (any its provider's take, with no model chosen), and never with a preset.
 */
export function checkRemoteModel(model: unknown, effort: unknown, preset: string | null, models: WindowModels | undefined): string | null {
  if (model == null && effort == null) return null;
  if (preset !== null) return "Pick a model or a preset, not both.";
  if ((model != null && typeof model !== "string") || (effort != null && typeof effort !== "string")) return "That isn't one of its models.";
  if (!models) return "Your Mac didn't list that provider's models.";
  const m = model == null ? null : models.models.find((x) => x.value === model);
  if (model != null && !m) return "That isn't one of its models.";
  if (effort != null && !(m ? m.effort_levels : models.models.flatMap((x) => x.effort_levels)).includes(effort as string)) return "That model has no such effort.";
  return null;
}

/** What a phone may choose between, as the backend lists it (Settings › Models): the preset's id, name and one line. */
export interface WindowPreset {
  id: string;
  name: string;
  summary: string;
}

export function windowPresets(presets: Preset[]): WindowPreset[] {
  return presets.map((h) => ({ id: h.id, name: h.name, summary: summary(h) }));
}

/** What the window knows when it checks a phone's request, read from its own settings and presets, never from the request. */
export interface RemoteContext {
  /** Settings › Remote control: "Let paired phones use Auto". */
  allowAuto: boolean;
  /** The ids of the presets the window offers. */
  presetIds: string[];
  /** Where the window lets a phone start a chat (see `windowProviders`); none listed: only the project's own. */
  providers?: WindowProvider[];
  /** Those providers' models (see `windowModels`). */
  models?: WindowModels[];
  /** The Claude accounts besides the default login (Settings → Accounts). */
  accounts?: WindowAccount[];
}

/** Why a phone may not have this workflow, or null: a chat or Step by step (an older phone's "team" is no workflow any more). */
function checkWorkflow(workflow: string): string | null {
  return workflow === "chat" || workflow === "steps" ? null : "A phone can only start a chat or Cards.";
}

/** Why a phone may not have this mode or preset, or null: Auto only when the Mac lets phones use it, a preset only if it is one of the Mac's. */
function checkChoice(permissions: string, preset: string | null, ctx: RemoteContext): string | null {
  if (permissions !== "ask" && permissions !== "auto") return "A phone can only choose Ask or Auto.";
  if (permissions === "auto" && !ctx.allowAuto) return "Auto from a phone is off. Turn it on in Settings, under Remote control.";
  if (preset !== null && !ctx.presetIds.includes(preset)) return "That isn't one of your presets.";
  return null;
}

/** Why a phone may not start a chat where it asks, or null: only on a provider the window listed, and without Auto or a Claude preset where it has none. */
function checkProvider(provider: string | null, permissions: string, preset: string | null, ctx: RemoteContext): string | null {
  if (provider === null) return null;
  const listed = (ctx.providers ?? []).find((p) => p.id === provider);
  if (!listed) return "That isn't one of your providers.";
  if (permissions === "auto" && !listed.auto) return `${listed.name} has no Auto mode: it asks before it acts.`;
  if (preset !== null && !listed.presets) return `${listed.name} runs on its own model: the presets don't apply to it.`;
  return null;
}

/** What the backend asks of the window when a phone starts a chat (see remote::NewChatRequest). */
export interface RemoteNewChat {
  id: string;
  folder: string;
  text: string;
  permissions: string;
  /** The id of one of the window's presets, or null for the project's own. */
  preset?: string | null;
  /** "chat" or "steps"; a team is started at the Mac. Missing: a chat. */
  workflow?: string | null;
  /** The id of one of the providers the window listed, or null (missing too) for the project's own. */
  provider?: string | null;
  /** The phone sent pictures with it: the chat starts without `text`, which the backend sends with them once the chat is ready. */
  hold_first?: boolean;
  /** One of the models the window listed for where it runs, or null (missing too) for its own; never with a preset. */
  model?: string | null;
  /** One of the effort levels the window listed for it, or null (missing too) for its own; never with a preset. */
  effort?: string | null;
  /** One of the Claude accounts the window listed, or null (missing too) for the default login. */
  account?: string | null;
  /** Web Claude's work (the user tapped Run on its card): on the project's own Claude account, and Auto by Settings › Web Claude. */
  web?: boolean;
}

/**
 * Whether the window starts the chat a phone asked for, and why not. The backend has checked the same things, but any window
 * can emit the event this one listens for, so this window checks for itself: the chat starts on Ask, or on Auto only when the
 * Mac's setting lets phones (`ctx`, read from the window's own settings, never from the event), with one of the window's
 * presets or the project's own, in a project the user already works in, with a message written and not enormous.
 */
export function checkRemoteNewChat(r: RemoteNewChat, isKnownProject: boolean, validText: boolean, ctx: RemoteContext = { allowAuto: false, presetIds: [] }): string | null {
  const choice = checkChoice(r.permissions, r.preset ?? null, ctx) ?? checkProvider(r.provider ?? null, r.permissions, r.preset ?? null, ctx);
  if (choice) return choice;
  const flow = checkWorkflow(r.workflow ?? "chat");
  if (flow) return flow;
  if (!validText) return "Write what the chat should start with.";
  if (!isKnownProject) return "That isn't one of your projects.";
  return null;
}

/** What the backend asks of the window when a phone puts a chat on Ask or Auto, or on a preset (see remote::SetPermissionsRequest). */
export interface RemoteSetPermissions {
  slot: string;
  permissions: string;
}
export interface RemoteSetPreset {
  slot: string;
  preset: string;
}
export interface RemoteSetWorkflow {
  slot: string;
  workflow: string;
}
/** A phone moves a chat to a Claude account (null: the default login; see remote::SetAccountRequest). */
export interface RemoteSetAccount {
  slot: string;
  account: string | null;
}

/** What the window knows of the chat a phone wants to move to another account. */
export interface AccountTarget {
  /** The window has this chat. */
  known: boolean;
  /** A thread under a coordinator on Claude Code: it runs on that chat's account, and goes where it goes (see `followsLead`). */
  thread: boolean;
  /** Its threads are still on their way to the account it was moved to last. */
  moving?: boolean;
  /** Whether the chat runs on Claude Code (an account is Claude Code's login). */
  onClaude: boolean;
  idle: boolean;
  asleep: boolean;
  /** Background tasks that the restart would stop: the window asks the user about that, and nobody is at the Mac to answer. */
  background: number;
}

/**
 * Whether the window moves a chat to an account for a phone, and why not (the backend checked the same; any window can emit what
 * this one listens for): only one of the window's own accounts, only an idle chat on Claude Code that isn't a thread, and never
 * over background tasks. A chat with threads takes them along, as at the Mac.
 */
export function checkRemoteSetAccount(account: unknown, target: AccountTarget, ctx: RemoteContext): string | null {
  const why = checkRemoteAccount(account, target.onClaude ? CLAUDE : "other", ctx);
  if (why) return why;
  if (!target.known) return "That chat isn't open on your Mac.";
  if (target.thread) return "A thread runs on its coordinator's account. Change the account in the coordinator's chat instead.";
  if (!target.onClaude) return "An account is for a chat on Claude Code.";
  if (target.asleep) return "This chat is asleep. Wake it first.";
  if (!target.idle) return "Claude is busy in this chat. Move it once it has finished.";
  if (target.moving) return "This chat's threads are still moving. Try again in a moment.";
  if (target.background > 0) return "This chat has background tasks running, which moving it would stop.";
  return null;
}

/** What the backend asks of the window when a phone closes a chat (see remote::CloseRequest). */
export interface RemoteClose {
  slot: string;
  /** For a team's Lead or agent: what the person agreed each agent loses (the backend checked it against what closing it throws away). */
  agreed?: Record<string, CloseAgreed>;
  /** The lasting id of each agent's thread, which its close is given: a slot may be another thread's by then. */
  threads?: Record<string, string>;
}

/** What the backend asks of the window when a phone picks the One project, or shows every project (null; see remote::SingleRequest). */
export interface RemoteSingle {
  folder: string | null;
}

/** The sidebar's One project as the backend is told it, for the phones that follow it (see remote::single::WindowSingle). */
export interface WindowSingle {
  folder: string;
  color: string | null;
}

/** What the backend asks of the window when a phone names a chat (see remote::RenameRequest). */
export interface RemoteRename {
  slot: string;
  title: string;
}

/** What the window knows of the chat a phone wants to close. */
export interface CloseTarget {
  known: boolean;
  /** A team's Lead or one of its agents: closed as the sidebar closes it, and only with what the person agreed to lose (`agreed`). */
  team: boolean;
  /** The phone said what the person agreed to lose (a phone that knows how to close a team's chat). */
  agreed?: boolean;
  /** Working or waiting on someone: it is stopped first. */
  busy: boolean;
  /** Background tasks (a workflow, a subagent, a command) that closing would stop: the sidebar asks the user, and nobody is at the Mac to answer. */
  background: number;
}

/** Whether the window closes a chat for a phone, and why not (the backend has checked too; any window can emit what this one listens for). */
export function checkRemoteClose(t: CloseTarget): string | null {
  if (!t.known) return "That chat isn't open on your Mac.";
  if (t.team) return t.agreed ? null : "That chat is part of a team: close it on your Mac.";
  if (t.busy) return "Claude is busy in this chat. Stop it first, then close it.";
  if (t.background > 0) return "This chat has background tasks running, which closing would stop.";
  return null;
}

/** What the window knows of the chat a phone wants to switch. */
export interface SwitchTarget {
  /** The window has this chat (and it is not an agent of a team: its Lead sets what it runs on). */
  known: boolean;
  idle: boolean;
  asleep: boolean;
  /** Background tasks (a workflow, a subagent, a command) that a restart would stop: the window asks the user about that, and nobody is at the Mac to answer. */
  background: number;
  /** What the chat runs on when that isn't Claude Code, and whether that has an auto mode; none for a chat on Claude. */
  provider?: { name: string; auto: boolean } | null;
}

/** Why a chat on another provider than Claude's can't be switched to this, or null: no Auto where there is none, and no Claude preset. */
function checkProviderSwitch(change: { permissions: string } | { preset: string } | { workflow: string }, provider: SwitchTarget["provider"]): string | null {
  if (!provider) return null;
  if ("permissions" in change && change.permissions === "auto" && !provider.auto) return `${provider.name} has no Auto mode: it asks before it acts.`;
  if ("preset" in change) return `${provider.name} runs on its own model: the presets don't apply to it.`;
  return null;
}

/**
 * Whether the window switches a chat for a phone, and why not: the same checks as the backend's (it checks again because any
 * window can emit what it listens for), and never over background tasks, which a restart would stop without anyone to ask.
 */
export function checkRemoteSwitch(change: { permissions: string } | { preset: string } | { workflow: string }, target: SwitchTarget, ctx: RemoteContext): string | null {
  const choice = "permissions" in change ? checkChoice(change.permissions, null, ctx) : "workflow" in change ? checkWorkflow(change.workflow) : checkChoice("ask", change.preset, ctx);
  if (choice) return choice;
  const onProvider = checkProviderSwitch(change, target.provider);
  if (onProvider) return onProvider;
  if (!target.known) return "That chat isn't open on your Mac.";
  if (target.asleep) return "This chat is asleep. Wake it first.";
  if (!target.idle) return "Claude is busy in this chat. Change it once it has finished.";
  if (target.background > 0) return "This chat has background tasks running, which switching would stop.";
  return null;
}

