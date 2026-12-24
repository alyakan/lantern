import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WebClaudeView } from "./webClaude";

const up: WebClaudeView = { enabled: true, link: "on", address: "https://mac.tail0.ts.net/mcp", error: null, since: null, new_chats_auto: true, auto_run: false, connections: [], links: [] };
const down = (since: number): WebClaudeView => ({ ...up, link: "down", address: null, error: "Tailscale is off.", since });
let view = up;
let changed = () => {};
const retry = vi.fn();
const notify = vi.fn();
vi.mock("./notify", () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock("../api", () => ({
  api: {
    webclaudeView: () => Promise.resolve(view),
    webclaudeCards: () => Promise.resolve([]),
    webclaudeProjects: () => Promise.resolve([]),
    webclaudeRetry: () => {
      retry();
      return Promise.resolve(view);
    },
    onWebclaudeChanged: (f: () => void) => {
      changed = f;
      return Promise.resolve(() => {});
    },
  },
}));

const { useWebClaudeInbox } = await import("./useWebClaude");
const { Inbox } = await import("../components/Inbox");

function Bar() {
  return <Inbox items={[]} onGo={vi.fn()} onDecide={vi.fn()} web={useWebClaudeInbox()} />;
}
const now = async (v: WebClaudeView) => {
  view = v;
  await act(async () => changed());
};
const waiting = (n: number) => screen.queryByRole("button", { name: n ? `What needs you, ${n} waiting` : "What needs you" });

describe("a connector that stays down", () => {
  beforeEach(() => {
    view = up;
    retry.mockReset();
    notify.mockReset();
  });

  it("is one row in the inbox with Try again, with no notification, and goes when it is back", async () => {
    render(<Bar />);
    await act(async () => {});
    expect(waiting(0)).toBeInTheDocument();
    await now({ ...down(5), link: "starting" });
    expect(waiting(0)).toBeInTheDocument();
    await now(down(5));
    await now(down(5));
    fireEvent.click(waiting(1)!);
    expect(screen.getAllByText("Claude can't reach Lantern")).toHaveLength(1);
    expect(screen.getByText("Tailscale is off.")).toBeInTheDocument();
    view = up;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {});
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Claude can't reach Lantern")).toBeNull();
    expect(waiting(0)).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  const gone = (since: number): WebClaudeView => ({ ...down(since), link: "gone", error: "Public access was turned off in Tailscale." });

  it("closed in Tailscale, is the same row: Try again opens it, and there is no notification", async () => {
    render(<Bar />);
    await act(async () => {});
    await now(gone(5));
    await now(gone(5));
    fireEvent.click(waiting(1)!);
    expect(screen.getAllByText("Claude can't reach Lantern")).toHaveLength(1);
    expect(screen.getByText("Public access was turned off in Tailscale.")).toBeInTheDocument();
    // Lantern doesn't keep trying to open that one.
    expect(screen.getByRole("button", { name: "Dismiss" }).title).not.toContain("keeps trying");
    // A try that fails keeps the row.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {});
    expect(waiting(1)).toBeInTheDocument();
    view = up;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => {});
    expect(retry).toHaveBeenCalledTimes(2);
    expect(waiting(0)).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  it("closed in Tailscale and dismissed, stays away while it is the same one and shows the next time", async () => {
    view = gone(5);
    render(<Bar />);
    await act(async () => {});
    fireEvent.click(waiting(1)!);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(waiting(0)).toBeInTheDocument();
    await now(gone(5));
    expect(waiting(0)).toBeInTheDocument();
    // Tailscale off and back meanwhile: still the same one.
    await now(down(5));
    expect(waiting(0)).toBeInTheDocument();
    await now(gone(5));
    expect(waiting(0)).toBeInTheDocument();
    await now(up);
    await now(gone(9));
    expect(waiting(1)).toBeInTheDocument();
  });

  it("closed in Tailscale after another trouble was dismissed, shows: that is news", async () => {
    view = down(5);
    render(<Bar />);
    await act(async () => {});
    fireEvent.click(waiting(1)!);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(waiting(0)).toBeInTheDocument();
    await now(gone(5));
    expect(waiting(1)).toBeInTheDocument();
  });

  it("is no row while it is off and being closed", async () => {
    render(<Bar />);
    await act(async () => {});
    await now({ ...down(5), enabled: false, link: "closing" });
    expect(waiting(0)).toBeInTheDocument();
  });

  it("dismissed, stays away for that trouble and comes back for another", async () => {
    view = down(5);
    render(<Bar />);
    await act(async () => {});
    fireEvent.click(waiting(1)!);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(waiting(0)).toBeInTheDocument();
    await now({ ...down(5), error: "Tailscale didn't answer." });
    expect(waiting(0)).toBeInTheDocument();
    await now(up);
    await now(down(9));
    expect(waiting(1)).toBeInTheDocument();
  });
});
