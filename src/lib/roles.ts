import builtin from "./roles.json";

/**
 * A role: what an agent is told to do (a brief with `{task}` where its task goes), the model it runs on, where it works and
 * whether it may edit. The built-in ones are in roles.json, which the backend reads too (it starts an agent a Lead asks for
 * by role); the user's own are per project (see roleStore.tsx).
 */
export interface Role {
  id: string;
  label: string;
  description: string;
  brief: string;
  model: string;
  isolation: "worktree" | "shared";
  /** It can only read: it has no editing tools and no shell, only a read-only git tool. */
  readOnly: boolean;
}

/** What an agent keeps of its role: shown on its card and in the sidebar, and its access is kept when it comes back. */
export interface AgentRole {
  id: string;
  label: string;
  read_only: boolean;
}

export const BUILTIN_ROLES: Role[] = builtin as Role[];
export const TASK_MARK = "{task}";

export const roleTag = (r: Role): AgentRole => ({ id: r.id, label: r.label, read_only: r.readOnly });

/** The brief with `task` in its place (at the end when the brief has no place for it); the same as the backend's. */
export function briefFor(role: Pick<Role, "brief">, task: string): string {
  return role.brief.includes(TASK_MARK) ? role.brief.split(TASK_MARK).join(task) : `${role.brief}\n\n${task}`;
}

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max).trimEnd()}…`);

/** "Reviewer: login form": the role's name and what the task is, until the user names the agent. */
export function agentName(role: Pick<Role, "label">, task: string): string {
  const what = clip(task.trim().split("\n")[0].trim(), 36);
  return what ? `${role.label}: ${what}` : role.label;
}

/** An id for a role of the user's own from its name: lowercase words with dashes, never one in `taken`. */
export function roleId(label: string, taken: string[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "role";
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/** Every role there is for a project: the built-in ones, then its own. */
export const allRoles = (custom: Role[]): Role[] => [...BUILTIN_ROLES, ...custom];
