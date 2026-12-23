/**
 * Whether a step's error output is a routine refusal and not the work failing: the person declined it, a permission or a hook
 * blocked it, or the tool's own guard turned it away (a file edited before it was read). Claude reads these and carries on, so
 * they are shown calmly, as a stop, never as a failure. (The backend says the same for the phone: ui_event.rs's is_refusal.)
 */
const SIGNS = [
  "doesn't want to proceed",
  "doesn't want to take this action",
  "tool use was rejected",
  "haven't granted it yet",
  "permission denied by",
  "hook error",
  "denied by the user",
  "has not been read yet",
  "has been modified since read",
];

export function isRefusal(output: string): boolean {
  const lower = output.toLowerCase();
  // "Permission to use Edit has been denied." — but not a failing command's own "denied" or "blocked by firewall".
  const denied = (lower.includes("permission to use") && lower.includes("has been denied")) || lower.includes("permission for this action has been denied");
  return denied || lower.trimStart().startsWith("blocked:") || SIGNS.some((s) => lower.includes(s));
}
