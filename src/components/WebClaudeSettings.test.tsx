import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WebClaudeView } from "../lib/webClaude";

let view: WebClaudeView;
const calls: unknown[] = [];
let failOn: string | null = null;
let afterRetry: WebClaudeView | null = null;
vi.mock("../api", () => ({
  api: {
    webclaudeView: () => Promise.resolve(view),
    onWebclaudeChanged: () => Promise.resolve(() => {}),
    webclaudeSetEnabled: (on: boolean) => {
      calls.push(["enabled", on]);
      if (failOn) return Promise.reject(failOn);
      view = { ...view, enabled: on, link: on ? "on" : "off", address: on ? "https://mac.tail0.ts.net/mcp" : null };
      return Promise.resolve(view);
    },
    webclaudeRetry: () => {
      calls.push(["retry"]);
      if (afterRetry) view = afterRetry;
      return Promise.resolve(view);
    },
    webclaudeSetAuto: (on: boolean) => {
      calls.push(["auto", on]);
      view = { ...view, new_chats_auto: on };
      return Promise.resolve(view);
    },
    webclaudeSetAutoRun: (on: boolean) => {
      calls.push(["auto_run", on]);
      view = { ...view, auto_run: on };
      return Promise.resolve(view);
    },
    webclaudeRevoke: (id: string) => {
      calls.push(["revoke", id]);
      view = { ...view, connections: [] };
      return Promise.resolve();
    },
  },
}));

const { WebClaudeSettings } = await import("./WebClaudeSettings");

const off = (): WebClaudeView => ({ enabled: false, link: "off", address: null, error: null, since: null, new_chats_auto: true, auto_run: false, connections: [], links: [] });

describe("Settings › Web Claude", () => {
  it("runs web Claude's work as it arrives only once turned on, and says what that lets through", async () => {
    render(<WebClaudeSettings />);
    await act(async () => {});
    const box = screen.getByRole("checkbox", { name: "Run web Claude's work as soon as it arrives" });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/whatever gets it to send work runs on this Mac unseen/)).toBeInTheDocument();
    fireEvent.click(box);
    await act(async () => {});
    expect(calls).toEqual([["auto_run", true]]);
    expect(screen.getByRole("checkbox", { name: "Run web Claude's work as soon as it arrives" })).toBeChecked();
  });

  beforeEach(() => {
    view = off();
    calls.length = 0;
    failOn = null;
    afterRetry = null;
  });

  it("turns on and shows the address to paste in claude.ai", async () => {
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.queryByText("https://mac.tail0.ts.net/mcp")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Let web Claude reach Lantern" }));
    await act(async () => {});
    expect(calls).toEqual([["enabled", true]]);
    expect(screen.getByText("https://mac.tail0.ts.net/mcp")).toBeInTheDocument();
    expect(screen.getByText(/type the code on it, then Allow/)).toBeInTheDocument();
  });

  it("says why it couldn't turn on, and stays off", async () => {
    failOn = "Funnel isn't allowed for this Mac in your tailnet.";
    render(<WebClaudeSettings />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("checkbox", { name: "Let web Claude reach Lantern" }));
    await act(async () => {});
    expect(screen.getByRole("alert")).toHaveTextContent("Funnel isn't allowed");
    expect(screen.getByRole("checkbox", { name: "Let web Claude reach Lantern" })).not.toBeChecked();
  });

  it("switches new chats between Auto and Ask", async () => {
    render(<WebClaudeSettings />);
    await act(async () => {});
    const box = screen.getByRole("checkbox", { name: "Start web Claude's chats on Auto" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await act(async () => {});
    expect(calls).toEqual([["auto", false]]);
    expect(box).not.toBeChecked();
  });

  it("lists connections and the canvases' projects, and disconnects one", async () => {
    view = { ...off(), enabled: true, link: "on", connections: [{ id: "g1", client: "Claude", created_at: 1, last_used: Date.now(), expires: Date.now() + 1e9 }], links: [{ canvas: "https://claude.ai/artifact/abc", title: "Rayak", folder: "/dev/rayak" }] };
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByText("→ rayak", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Claude" }));
    await act(async () => {});
    expect(calls).toEqual([["revoke", "g1"]]);
    expect(screen.getByText("Nothing is connected.")).toBeInTheDocument();
  });

  const on = (more: Partial<WebClaudeView>): WebClaudeView => ({ ...off(), enabled: true, link: "on", ...more });

  it("says it is reachable only when it is, not because the setting is on", async () => {
    view = on({ address: "https://mac.tail0.ts.net/mcp" });
    const { unmount } = render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("On. Claude on claude.ai can reach Lantern.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    unmount();
    view = on({ link: "starting" });
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Starting…");
    expect(screen.getByRole("status")).not.toHaveTextContent("can reach Lantern");
  });

  it("says what it waits for while it starts", async () => {
    view = on({ link: "starting", error: "Tailscale didn't answer. It may still be starting.", since: 1 });
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Starting…");
    expect(screen.getByRole("status")).toHaveTextContent("Tailscale didn't answer. It may still be starting.");
  });

  it("says why it is down, and Try again brings it back", async () => {
    view = on({ link: "down", error: "Tailscale is off. Turn it on, then try again.", since: 1 });
    afterRetry = on({ address: "https://mac.tail0.ts.net/mcp" });
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Claude can't reach Lantern.");
    expect(screen.getByRole("status")).toHaveTextContent("Tailscale is off.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {});
    expect(calls).toEqual([["retry"]]);
    expect(screen.getByRole("status")).toHaveTextContent("can reach Lantern.");
    expect(screen.getByText("https://mac.tail0.ts.net/mcp")).toBeInTheDocument();
  });

  it("says public access was turned off in Tailscale, and that Lantern leaves it so until Try again", async () => {
    view = on({ link: "gone", error: "Public access was turned off in Tailscale.", since: 1 });
    afterRetry = on({ address: "https://mac.tail0.ts.net/mcp" });
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Claude can't reach Lantern.");
    expect(screen.getByRole("status")).toHaveTextContent("Public access was turned off in Tailscale.");
    expect(screen.getByRole("status")).toHaveTextContent("Lantern leaves it off until you try again.");
    expect(screen.getByRole("status")).not.toHaveTextContent("keeps trying");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {});
    expect(calls).toEqual([["retry"]]);
    expect(screen.getByRole("status")).toHaveTextContent("can reach Lantern.");
  });

  it("off, says nothing of its state", async () => {
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("off with its public address still open, says so and that Lantern keeps trying", async () => {
    view = { ...off(), link: "closing", error: "Tailscale is off." };
    const { unmount } = render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("checkbox", { name: "Let web Claude reach Lantern" })).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("The public address couldn't be closed yet.");
    expect(screen.getByRole("status")).toHaveTextContent("Tailscale is off.");
    expect(screen.getByRole("status")).toHaveTextContent("Lantern no longer listens there, and keeps trying to close it.");
    unmount();
    // At launch, before the first try has ended.
    view = { ...off(), link: "closing" };
    render(<WebClaudeSettings />);
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Closing the public address…");
  });
});
