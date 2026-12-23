import { describe, expect, it } from "vitest";
import { isRefusal } from "./refusal";

describe("isRefusal", () => {
  it("knows a declined, blocked or guarded step from one that failed", () => {
    for (const refused of [
      "The user doesn't want to proceed with this tool use. The tool use was rejected",
      "Claude requested permissions to use Bash, but you haven't granted it yet.",
      "Permission to use Edit has been denied.",
      "PreToolUse:Bash hook error: Blocked: command contains chaining operator ';'.",
      "Blocked: no.",
      "<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>",
    ]) {
      expect(isRefusal(refused), refused).toBe(true);
    }
    for (const failed of ["error[E0308]: mismatched types", "Exit code 101\nthread 'main' panicked", "No such file or directory", "remote: error: push was blocked by a branch rule", "curl: (7) request blocked by firewall", "git: permission denied (publickey)", "Your session has been denied access", ""]) {
      expect(isRefusal(failed), failed).toBe(false);
    }
  });
});
