import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { AccountsSettings } from "./AccountsSettings";
import { ModelsPicker } from "./ModelsPicker";

let calls: [string, Record<string, unknown>][] = [];
let listed: { id: string; name: string }[] = [];
let signedIn: Record<string, string | null> = {};

const backend = () =>
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push([cmd, a]);
    if (cmd === "list_accounts") return listed;
    if (cmd === "claude_login") return { logged_in: !!signedIn[String(a.account)], account: signedIn[String(a.account)] ?? null };
    if (cmd === "add_account") return { id: String(a.name).toLowerCase(), name: a.name };
    if (cmd === "account_login") return { logged_in: true, account: "me@work.dev" };
    if (cmd === "remove_account") return null;
    return null;
  });
const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);

beforeEach(() => {
  clearMocks();
  calls = [];
  listed = [{ id: "work", name: "Work" }];
  signedIn = { work: "me@work.dev" };
});
afterEach(cleanup);

describe("Settings → Accounts", () => {
  it("lists each account with who it is signed in as, asked of its own folder", async () => {
    backend();
    render(<AccountsSettings claudePath="/bin/claude" onChanged={() => {}} />);
    expect(await screen.findByText("Signed in as me@work.dev")).toBeInTheDocument();
    expect(sent("claude_login")).toEqual([{ claudePath: "/bin/claude", account: "work" }]);
  });

  it("adds an account and starts its sign-in at once", async () => {
    backend();
    const onChanged = vi.fn();
    render(<AccountsSettings claudePath="/bin/claude" onChanged={onChanged} />);
    await screen.findByText("Work");
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "Home" } });
    fireEvent.click(screen.getByRole("button", { name: "Add and sign in" }));
    await waitFor(() => expect(sent("account_login")).toEqual([{ claudePath: "/bin/claude", id: "home" }]));
    expect(sent("add_account")).toEqual([{ name: "Home" }]);
    expect(onChanged).toHaveBeenCalledWith([{ id: "work", name: "Work" }, { id: "home", name: "Home" }]);
  });

  it("removes an account and says which one went, so a project that started on it is reset", async () => {
    backend();
    const onChanged = vi.fn();
    render(<AccountsSettings claudePath="/bin/claude" onChanged={onChanged} />);
    await screen.findByText("Work");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith([], "work"));
    expect(sent("remove_account")).toEqual([{ claudePath: "/bin/claude", id: "work" }]);
  });

  it("can't sign anything in while Claude Code isn't found", async () => {
    backend();
    render(<AccountsSettings claudePath={null} onChanged={() => {}} />);
    expect(await screen.findByText(/Claude Code wasn't found/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sign in/ })).toBeDisabled();
    expect(sent("claude_login")).toEqual([]);
  });
});

describe("The account row of the model menu", () => {
  const picker = (accounts: Partial<Parameters<typeof ModelsPicker>[0]["accounts"] & object>) => <ModelsPicker running="claude-opus-5-5" chosen={null} onChoose={() => {}} accounts={{ list: [{ id: "work", name: "Work" }], chosen: "", onChoose: () => {}, ...accounts }} />;
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: /Signed in as/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Account/ }));
  };

  it("offers the default login and each account, and says which one is chosen", () => {
    const onChoose = vi.fn();
    render(picker({ onChoose }));
    expect(screen.getByRole("button", { name: /Signed in as Default login/ })).toHaveTextContent("Opus 5.5Default login");
    open();
    expect(screen.getByRole("menuitemradio", { name: "Default login" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Work" }));
    expect(onChoose).toHaveBeenCalledWith("work");
  });

  it("says what moving a started chat does, and says nothing of it for a new one", () => {
    const { rerender } = render(picker({ chosen: "work", started: true }));
    open();
    expect(screen.getByText(/restarts the chat on the same conversation/)).toBeInTheDocument();
    rerender(picker({ chosen: "work" }));
    expect(screen.queryByText(/restarts the chat on the same conversation/)).not.toBeInTheDocument();
  });

  it("can't be changed while the chat's threads are still moving, and says so", () => {
    render(picker({ moving: true }));
    open();
    expect(screen.getByRole("menuitem", { name: /^Account/ })).toHaveTextContent("Its threads are still moving");
    expect(screen.queryByRole("menuitemradio", { name: "Work" })).toBeNull();
  });

  it("isn't there with no account added", () => {
    render(picker({ list: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Opus 5.5" }));
    expect(screen.queryByRole("menuitem", { name: /^Account/ })).toBeNull();
  });
});
