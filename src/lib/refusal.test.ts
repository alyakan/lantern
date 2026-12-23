import { describe, expect, it } from "vitest";
import { isRefusal } from "./refusal";

describe("isRefusal", () => {
  it("knows a declined, blocked or guarded step from one that failed", () => {
    for (const refused of [
      "The user doesn't want to proceed with this tool use. The tool use was rejected",
      "Claude requested permissions to use Bash, but you haven't granted it yet.",
      "Permission to use Edit has been denied.",
      "PreToolUse:Bash hook error: Blocked: command contains chaining operator ';'.",
      "  \nThe user doesn't want to take this action right now.",
      "Permission for this action has been denied. Reason: nope",
      "<tool_use_error>File has been modified since read, either by the user or by a linter.</tool_use_error>",
      "<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>",
    ]) {
      expect(isRefusal(refused), refused).toBe(true);
    }
    for (const failed of ["error[E0308]: mismatched types", "Exit code 101\nthread 'main' panicked", "No such file or directory", "remote: error: push was blocked by a branch rule", "curl: (7) request blocked by firewall", "git: permission denied (publickey)", "Your session has been denied access", "",
      // A failing command that happens to use the harness's words somewhere in its output is still a failure.
      "ssh: connect to host prod port 22: Permission denied by server",
      "Permission denied by server (publickey)",
      "Exit code 255\nPermission denied by server",
      "Exit code 1\nthe build hook error was ignored, then: tool use was rejected by the proxy",
      "curl: (22) The requested URL returned error: 403 denied by the user agent policy",
      "git push: remote: Blocked: this branch is protected",
      "Blocked: the port is in use",
      "grep: File has not been read yet: no such file",
      "Wrote notes: the user doesn't want to proceed warnings were printed",
    ]) {
      expect(isRefusal(failed), failed).toBe(false);
    }
  });

  it("takes the file guards' words only from the file tools, and the others' from any tool", () => {
    const guard = "<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>";
    expect(isRefusal(guard, "Edit")).toBe(true);
    expect(isRefusal(guard, "Write")).toBe(true);
    // A command that prints the guard's words is the command failing.
    expect(isRefusal(guard, "Bash")).toBe(false);
    expect(isRefusal("The user doesn't want to proceed with this tool use.", "Bash")).toBe(true);
  });
});
