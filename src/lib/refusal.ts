/**
 * Whether a step's error output is a routine refusal and not the work failing: the person declined it, a permission or a hook
 * blocked it, or the tool's own guard turned it away (a file edited before it was read). Claude reads these and carries on, so
 * they are shown calmly, as a stop, never as a failure. (The backend says the same for the phone: ui_event.rs's is_refusal.)
 *
 * Only the Claude CLI's own shapes count, and only at the very start of the result, where the CLI writes them: a failing
 * command that prints "Permission denied by server" or "tool use was rejected" somewhere in its output is the command failing,
 * and stays red.
 */

/** The tools whose own guard writes "File has not been read yet" and "File has been modified since read". */
const FILE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

const firstLine = (text: string): string => text.split("\n", 1)[0];

/** "PreToolUse:Bash hook error: …": a hook name (no spaces, a colon), then " hook error". */
function isHookError(line: string): boolean {
  const at = line.indexOf(" hook error");
  if (at <= 0) return false;
  const head = line.slice(0, at);
  return head.includes(":") && !/\s/.test(head);
}

/** `tool`: the tool that ran, when it is known. */
export function isRefusal(output: string, tool?: string): boolean {
  const text = output.trimStart();
  const lower = text.toLowerCase();
  const line = firstLine(lower);
  // The person declined: "The user doesn't want to proceed with this tool use. The tool use was rejected …".
  if (lower.startsWith("the user doesn't want to proceed") || lower.startsWith("the user doesn't want to take this action")) return true;
  // "Claude requested permissions to use Bash, but you haven't granted it yet."
  if (lower.startsWith("claude requested permissions to use ") && line.includes("haven't granted it yet")) return true;
  // "Permission to use Edit has been denied." / "Permission for this action has been denied."
  if ((lower.startsWith("permission to use ") && line.includes(" has been denied")) || lower.startsWith("permission for this action has been denied")) return true;
  if (lower.startsWith("denied by the user")) return true;
  if (isHookError(firstLine(text))) return true;
  // The file tools' own guard, wrapped in the CLI's tool_use_error tag, only from the tools that have it.
  if (lower.startsWith("<tool_use_error>") && (tool === undefined || FILE_TOOLS.has(tool))) {
    const body = line.slice("<tool_use_error>".length);
    return body.startsWith("file has not been read yet") || body.includes("has been modified since read");
  }
  return false;
}
