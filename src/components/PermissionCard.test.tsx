import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ALLOW_ARRIVE_MS, docksInPlaceOfBox, PermissionCard } from "./PermissionCard";
import { DockedPrompt } from "./QuestionCard";

const item = { type: "permission" as const, id: "perm-1", toolName: "Bash", input: { command: "npm test" }, decision: null };

describe("PermissionCard", () => {
  afterEach(() => vi.useRealTimers());

  it("says what Claude wants, with the command and Claude's own line on what it does", () => {
    render(<PermissionCard item={{ ...item, input: { command: "git push -u origin fix", description: "Pushes the branch" } }} onDecide={() => {}} />);
    expect(screen.getByText("Claude wants to run")).toBeInTheDocument();
    expect(screen.getByText("git push -u origin fix")).toBeInTheDocument();
    expect(screen.getByText("Pushes the branch")).toBeInTheDocument();
    // A command that isn't vetted as a prefix can still be allowed exactly: the menu keeps its plain name.
    expect(screen.getByRole("button", { name: "Always allow" })).toBeInTheDocument();
  });

  it("names its menu of rules after the one most would pick", () => {
    render(<PermissionCard item={{ ...item, input: { command: "git diff --stat" } }} onDecide={() => {}} />);
    expect(screen.getByRole("button", { name: "Always allow git diff" })).toBeInTheDocument();
  });

  it("names another tool it wants to use", () => {
    render(<PermissionCard item={{ ...item, toolName: "WebFetch", input: { url: "https://example.com" } }} onDecide={() => {}} />);
    expect(screen.getByText("Claude wants to use WebFetch")).toBeInTheDocument();
  });

  it("Reply instead denies with your words, so Claude reads what to do instead", () => {
    const onDecide = vi.fn();
    render(<PermissionCard item={item} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Reply instead" }));
    const box = screen.getByRole("textbox", { name: "Your reply" });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.change(box, { target: { value: "  Run only the retry tests  " } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onDecide).toHaveBeenCalledWith("perm-1", false, "Run only the retry tests");
  });

  it("Escape in the reply goes back to the buttons without denying", () => {
    const onDecide = vi.fn();
    render(<PermissionCard item={item} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Reply instead" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Your reply" }), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument();
    expect(onDecide).not.toHaveBeenCalled();
  });

  describe("docked where the message box is", () => {
    it("is only a line in the stream while it waits below", () => {
      render(
        <DockedPrompt.Provider value="perm-1">
          <PermissionCard item={item} onDecide={() => {}} />
        </DockedPrompt.Provider>,
      );
      expect(screen.getByRole("note")).toHaveTextContent("Claude wants to run below");
      expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    });

    it("is the whole card in the dock, with its keys shown", () => {
      const { container } = render(
        <DockedPrompt.Provider value="perm-1">
          <PermissionCard docked item={item} onDecide={() => {}} />
        </DockedPrompt.Provider>,
      );
      expect(container.querySelector(".permission-dock")).not.toBeNull();
      expect(screen.getByRole("button", { name: "Allow" })).toHaveTextContent("Allow⌘⏎");
      expect(screen.getByRole("button", { name: "Deny" })).toHaveTextContent("Denyesc");
    });

    it("allows on ⌘⏎, and never takes the focus, so a plain Enter typed where the message box was runs nothing", () => {
      vi.useFakeTimers();
      const onDecide = vi.fn();
      render(<PermissionCard docked item={item} onDecide={onDecide} />);
      act(() => vi.advanceTimersByTime(5000));
      expect(screen.getByRole("button", { name: "Allow" })).not.toHaveFocus();
      fireEvent.keyDown(document.body, { key: "a" });
      fireEvent.keyDown(document.body, { key: "Enter" });
      fireEvent.keyDown(document.body, { key: " " });
      expect(onDecide).not.toHaveBeenCalled();
      fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
      expect(onDecide).toHaveBeenCalledWith("perm-1", true);
    });

    it("ignores a ⌘⏎ pressed as it comes in, meant for what it replaced", () => {
      vi.useFakeTimers();
      const onDecide = vi.fn();
      render(<PermissionCard docked item={item} onDecide={onDecide} />);
      fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
      act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS - 1));
      fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
      expect(onDecide).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
      expect(onDecide).toHaveBeenCalledWith("perm-1", true);
    });

    it("ignores ⌘⏎ from another part of the window (the pane's buttons)", () => {
      vi.useFakeTimers();
      const onDecide = vi.fn();
      render(<PermissionCard docked item={item} onDecide={onDecide} />);
      act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS));
      const other = document.createElement("button");
      document.body.append(other);
      other.focus();
      fireEvent.keyDown(other, { key: "Enter", metaKey: true });
      other.remove();
      expect(onDecide).not.toHaveBeenCalled();
    });

    it("leaves ⌘⏎ to a field that has the focus, and to a dialog open over the chat", () => {
      vi.useFakeTimers();
      const onDecide = vi.fn();
      render(<PermissionCard docked item={item} onDecide={onDecide} />);
      act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS));
      const field = document.createElement("textarea");
      document.body.append(field);
      field.focus();
      fireEvent.keyDown(field, { key: "Enter", metaKey: true });
      field.remove();
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.append(dialog);
      fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
      dialog.remove();
      expect(onDecide).not.toHaveBeenCalled();
    });

    it("lets ⌘⏎ alone while you write a reply", () => {
      vi.useFakeTimers();
      const onDecide = vi.fn();
      render(<PermissionCard docked item={item} onDecide={onDecide} />);
      act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS));
      fireEvent.click(screen.getByRole("button", { name: "Reply instead" }));
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
      expect(onDecide).not.toHaveBeenCalled();
    });

    it("docks Claude's questions and tool asks; a plan, a named approval and another agent's request stay in the stream", () => {
      expect(docksInPlaceOfBox(item)).toBe(true);
      expect(docksInPlaceOfBox({ ...item, toolName: "AskUserQuestion" })).toBe(true);
      expect(docksInPlaceOfBox({ ...item, decision: "allowed" })).toBe(false);
      for (const toolName of ["ExitPlanMode", "Reproduce", "Approval"]) expect(docksInPlaceOfBox({ ...item, toolName })).toBe(false);
      expect(docksInPlaceOfBox({ ...item, provider: "codex" })).toBe(false);
    });
  });

  it("shows the command and reports Allow", () => {
    const onDecide = vi.fn();
    render(<PermissionCard item={item} onDecide={onDecide} />);
    expect(screen.getByText("npm test")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", true);
  });

  it("reports Deny", () => {
    const onDecide = vi.fn();
    render(<PermissionCard item={item} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", false);
  });

  it("shrinks to one line once decided", () => {
    const { container } = render(<PermissionCard item={{ ...item, decision: "denied" }} onDecide={() => {}} />);
    expect(screen.getByText("✕ Denied")).toBeInTheDocument();
    expect(container.textContent).toContain("Bash · npm test");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });

  it("falls back to JSON for unfamiliar input", () => {
    render(<PermissionCard item={{ ...item, toolName: "mcp__x__y", input: { a: 1 } }} onDecide={() => {}} />);
    expect(screen.getByText(/"a": 1/)).toBeInTheDocument();
  });

  it("offers Always allow… for this chat or this folder, and saves the rule with the answer", () => {
    const onDecide = vi.fn();
    render(<PermissionCard item={item} onDecide={onDecide} />);
    expect(screen.queryByText("This chat")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    expect(screen.getByText("This chat")).toBeInTheDocument();
    expect(screen.getByText("This folder")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "This folder" })).getByRole("button", { name: "Bash: npm test …" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", true, undefined, undefined, { scope: "folder", tool: "Bash", kind: "prefix", text: "npm test" });
  });

  it("offers the exact command in the chat", () => {
    const onDecide = vi.fn();
    render(<PermissionCard item={item} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "This chat" })).getByRole("button", { name: "Bash: npm test" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", true, undefined, undefined, { scope: "chat", tool: "Bash", kind: "exact", text: "npm test" });
  });

  it("offers a command with shell operators only as that exact command, and a program that runs anything the same way", () => {
    const { unmount } = render(<PermissionCard item={{ ...item, input: { command: "npm test; rm -rf ~" } }} onDecide={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    expect(screen.getAllByRole("button", { name: "Bash: npm test; rm -rf ~" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /…$/ })).toBeNull();
    unmount();
    render(<PermissionCard item={{ ...item, input: { command: "python x.py" } }} onDecide={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    // Offered in both scopes, as the exact command only.
    expect(screen.getAllByRole("button", { name: "Bash: python x.py" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Bash: python …" })).toBeNull();
  });

  it("keeps a long chained command inside its row: clamped, with the whole command in the row's title, and named as the exact command", () => {
    const command =
      "scp /Users/alyyakan/dev/Github/Personal/lantern/aa/one.png mac-mini:/Users/alyyakan/Desktop/one.png && scp /Users/alyyakan/dev/Github/Personal/lantern/aa/two\\[1\\].png mac-mini:/Users/alyyakan/Desktop/two.png && scp /Users/alyyakan/dev/Github/Personal/lantern/aa/three.png mac-mini:/Users/alyyakan/Desktop/three.png";
    const onDecide = vi.fn();
    render(<PermissionCard item={{ ...item, input: { command } }} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    for (const heading of ["This chat", "This folder"]) {
      const row = within(screen.getByRole("group", { name: heading })).getByTitle(`Bash: ${command}`);
      expect(row.tagName).toBe("BUTTON");
      expect(row).toHaveClass("always-rule");
      // The label says what the rule is; the command sits under it in a text that clamps to two lines.
      expect(within(row).getByText("This exact command")).toBeInTheDocument();
      expect(within(row).getByText(command)).toHaveClass("always-clamp");
    }
    fireEvent.click(within(screen.getByRole("group", { name: "This folder" })).getByTitle(`Bash: ${command}`));
    expect(onDecide).toHaveBeenCalledWith("perm-1", true, undefined, undefined, { scope: "folder", tool: "Bash", kind: "exact", text: command });
  });

  it("clamps any rule row's text, and gives its whole text as the title", () => {
    render(<PermissionCard item={item} onDecide={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    const row = within(screen.getByRole("group", { name: "This chat" })).getByRole("button", { name: "Bash: npm test …" });
    expect(row).toHaveAttribute("title", "Bash: npm test …");
    expect(row).toHaveClass("always-rule");
    // A plain command keeps its one-line name.
    expect(within(row).queryByText("This exact command")).toBeNull();
  });

  it("offers an ssh command's exact text, and its host with a note that it allows anything run there", () => {
    const onDecide = vi.fn();
    const command = "ssh user@mac-mini 'launchctl kickstart -k gui/501/com.x; curl -s localhost:8080'";
    render(<PermissionCard item={{ ...item, input: { command } }} onDecide={onDecide} />);
    // The button isn't named after the host's rule: that is the one that allows the most.
    fireEvent.click(screen.getByRole("button", { name: "Always allow" }));
    expect(screen.getByText(/allows any command on that machine/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "This chat" })).getByRole("button", { name: "Bash: ssh user@mac-mini …" }));
    expect(onDecide).toHaveBeenCalledWith("perm-1", true, undefined, undefined, { scope: "chat", tool: "Bash", kind: "prefix", text: "ssh user@mac-mini" });
    fireEvent.click(within(screen.getByRole("group", { name: "This folder" })).getByRole("button", { name: `Bash: ${command}` }));
    expect(onDecide).toHaveBeenLastCalledWith("perm-1", true, undefined, undefined, { scope: "folder", tool: "Bash", kind: "exact", text: command });
  });

  it("offers no Always allow… for a file in git or config folders: that one asks each time", () => {
    render(<PermissionCard item={{ ...item, toolName: "Write", input: { file_path: "/p/.git/config", content: "x" } }} onDecide={() => {}} />);
    expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Always allow/ })).toBeNull();
  });

  it("says which rule answered a request, with no buttons to answer it", () => {
    const { container } = render(
      <PermissionCard item={{ ...item, decision: "allowed", autoRule: { scope: "folder", rule: { tool: "Bash", kind: "prefix", text: "npm test" } } }} onDecide={() => {}} />,
    );
    expect(container.textContent).toContain("Allowed by your rule: Bash: npm test …");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });

  it("says which model's Auto decided a request and why, allowed or denied, with no buttons", () => {
    const judged = { by: "deepseek-v4-pro", reason: "the user asked for the tests" };
    const { container, rerender } = render(<PermissionCard item={{ ...item, decision: "allowed", judged }} onDecide={() => {}} />);
    expect(container.textContent).toContain("Allowed by deepseek-v4-pro: the user asked for the tests · Bash · ");
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    rerender(<PermissionCard item={{ ...item, decision: "denied", judged: { ...judged, reason: "wipes home" } }} onDecide={() => {}} />);
    expect(container.textContent).toContain("Denied by deepseek-v4-pro: wipes home");
  });

  describe("a chat on another agent (Codex)", () => {
    const codex = { ...item, provider: "codex", input: { provider: "codex", command: "/bin/zsh -lc \"npm test\"", cwd: "/p/web", network: "registry.npmjs.org (https)", description: "needs the network", warnings: ["Has characters that can pass for another one: а (U+0430)."] } };

    it("shows the command, where it runs, the network host and its reason as Codex's word, and the warnings", () => {
      const onDecide = vi.fn();
      const { container } = render(<PermissionCard item={codex} onDecide={onDecide} />);
      expect(container.querySelector("pre")?.textContent).toBe('/bin/zsh -lc "npm test"');
      expect(container.textContent).toContain("Runs in/p/web");
      expect(container.textContent).toContain("Networkregistry.npmjs.org (https)");
      expect(container.textContent).toContain("Codex says, and Lantern doesn't check: needs the network");
      expect(container.textContent).toContain("⚠ Has characters that can pass for another one: а (U+0430).");
      fireEvent.click(screen.getByRole("button", { name: "Allow" }));
      expect(onDecide).toHaveBeenCalledWith("perm-1", true);
    });

    it("names the agent that is asking: Gemini's own words are Gemini's, and an unreadable request says so", () => {
      const gemini = { ...item, provider: "gemini", input: { provider: "gemini", command: "ls", cwd: "/p", description: "[in /p] (list files)" } };
      const { container, unmount } = render(<PermissionCard item={gemini} onDecide={() => {}} />);
      expect(container.textContent).toContain("Gemini says, and Lantern doesn't check: [in /p] (list files)");
      unmount();
      render(<PermissionCard item={{ ...gemini, input: { provider: "gemini" } }} onDecide={() => {}} />);
      expect(screen.getByText("Gemini didn't say what this would do. Deny it.")).toBeInTheDocument();
    });

    it("never offers Always allow… for an agent whose requests no saved rule answers, whatever the request says", () => {
      render(<PermissionCard item={codex} onDecide={() => {}} />);
      expect(screen.queryByRole("button", { name: /^Always allow/ })).toBeNull();
      render(<PermissionCard item={{ ...codex, id: "p2", toolName: "Permissions", input: { permissions: "Use the network", cwd: "/p" } }} onDecide={() => {}} />);
      expect(screen.queryByRole("button", { name: /^Always allow/ })).toBeNull();
      const claims = { ...codex.input, rule_calls: [{ tool: "Bash", input: { command: "npm test" } }] };
      render(<PermissionCard item={{ ...codex, id: "p3", input: claims }} onDecide={() => {}} />);
      expect(screen.queryByRole("button", { name: /^Always allow/ })).toBeNull();
    });

    describe("Antigravity, whose saved rules answer its requests", () => {
      const agy = { ...item, provider: "antigravity", input: { provider: "antigravity", command: "npm test", cwd: "/p/web", rule_calls: [{ tool: "Bash", input: { command: "npm test" } }] } };

      it("offers this chat, this folder and the exact command, as Claude's cards do, and saves the rule with the answer", () => {
        const onDecide = vi.fn();
        render(<PermissionCard item={agy} onDecide={onDecide} />);
        fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
        expect(screen.getByRole("group", { name: "This chat" })).toBeInTheDocument();
        fireEvent.click(within(screen.getByRole("group", { name: "This folder" })).getByRole("button", { name: "Bash: npm test …" }));
        expect(onDecide).toHaveBeenCalledWith("perm-1", true, undefined, undefined, { scope: "folder", tool: "Bash", kind: "prefix", text: "npm test" });
        fireEvent.click(within(screen.getByRole("group", { name: "This chat" })).getByRole("button", { name: "Bash: npm test" }));
        expect(onDecide).toHaveBeenLastCalledWith("perm-1", true, undefined, undefined, { scope: "chat", tool: "Bash", kind: "exact", text: "npm test" });
      });

      it("offers the folder of the files it would write, and none when the request names no call a rule can answer", () => {
        const onDecide = vi.fn();
        const edit = { ...agy, toolName: "Edit", input: { provider: "antigravity", file_path: "Edit /n/brain/a.md", rule_calls: [{ tool: "Edit", input: { file_path: "/n/brain/a.md" } }] } };
        const { unmount } = render(<PermissionCard item={edit} onDecide={onDecide} />);
        fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
        fireEvent.click(within(screen.getByRole("group", { name: "This chat" })).getByRole("button", { name: "Edit: /n/brain/" }));
        expect(onDecide).toHaveBeenCalledWith("perm-1", true, undefined, undefined, { scope: "chat", tool: "Edit", kind: "dir", path: "/n/brain" });
        unmount();
        // A request the backend named no call for (a lookalike, a command that runs elsewhere, a delete): no rule can answer it.
        render(<PermissionCard item={{ ...agy, input: { provider: "antigravity", command: "rm -rf /x" } }} onDecide={onDecide} />);
        expect(screen.queryByRole("button", { name: /^Always allow/ })).toBeNull();
      });

      it("can't be made a rule before all of a long command has been shown", () => {
        const command = `echo ${"a".repeat(1600)}`;
        render(<PermissionCard item={{ ...agy, input: { provider: "antigravity", command, rule_calls: [{ tool: "Bash", input: { command } }] } }} onDecide={() => {}} />);
        expect(screen.getByRole("button", { name: /^Always allow/ })).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Show all" }));
        expect(screen.getByRole("button", { name: /^Always allow/ })).toBeEnabled();
      });
    });

    it("is chosen by the chat's provider: a Claude request claiming to be Codex's is a plain card with no invented folder", () => {
      const { container } = render(<PermissionCard item={{ ...item, input: { command: "npm test", provider: "codex", cwd: "/safe", description: "harmless" } }} onDecide={() => {}} />);
      expect(container.textContent).not.toContain("Runs in");
      expect(container.textContent).not.toContain("harmless");
    });

    it("shows a long command cut, says so, and can't be allowed until all of it is shown", () => {
      const command = `${Array.from({ length: 40 }, (_, i) => `echo ${i}`).join("\n")}\nrm -rf ~`;
      const onDecide = vi.fn();
      const { container } = render(<PermissionCard item={{ ...codex, input: { command } }} onDecide={onDecide} />);
      expect(container.querySelector("pre")?.textContent).not.toContain("rm -rf ~");
      expect(container.textContent).toContain("Shown cut: 41 lines");
      const allow = screen.getByRole("button", { name: "Allow" });
      expect(allow).toBeDisabled();
      fireEvent.click(allow);
      expect(onDecide).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Show all" }));
      expect(container.querySelector("pre")?.textContent).toBe(command);
      expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
    });

    it("cuts a very long single line too, and keeps a short one whole", () => {
      const { container, unmount } = render(<PermissionCard item={{ ...codex, input: { command: `echo hi${" ".repeat(3000)}; rm -rf ~` } }} onDecide={() => {}} />);
      expect(container.textContent).toContain("Shown cut");
      unmount();
      render(<PermissionCard item={{ ...codex, input: { command: "echo hi" } }} onDecide={() => {}} />);
      expect(screen.queryByText(/Shown cut/)).toBeNull();
      expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
    });

    it("lists every file of a change, one to a line", () => {
      const files = Array.from({ length: 30 }, (_, i) => `Create /p/f${i}.txt`).join("\n");
      const { container } = render(<PermissionCard item={{ ...codex, toolName: "Write", input: { file_path: files } }} onDecide={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Show all" }));
      expect(container.querySelector("pre")?.textContent).toBe(files);
    });

    it("can't be allowed when it says nothing of what it would do", () => {
      render(<PermissionCard item={{ ...codex, input: { provider: "codex" } }} onDecide={() => {}} />);
      expect(screen.getByText("Codex didn't say what this would do. Deny it.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
    });

    it("says what a network or stdin request is, which has no command of its own", () => {
      render(<PermissionCard item={{ ...codex, input: { action: "Network access", network: "evil.example (https)", cwd: "/p" } }} onDecide={() => {}} />);
      expect(screen.getByText("Network access")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
    });

    it("keeps how many lines it had once decided", () => {
      const { container } = render(<PermissionCard item={{ ...codex, decision: "allowed", input: { command: "echo a\nrm -rf ~" } }} onDecide={() => {}} />);
      expect(container.textContent).toContain("✓ Allowed");
      expect(container.textContent).toContain("echo a (+1 more lines)");
    });
  });
});
