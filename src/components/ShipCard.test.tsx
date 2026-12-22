import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ShipCard } from "./ShipCard";
import { api } from "../api";
import type { ShipCard as Card, ShipProposal, ShipRunCard } from "../types";

vi.mock("../api", () => ({
  api: {
    shipCard: vi.fn(),
    shipTrust: vi.fn(),
    shipPrepare: vi.fn(),
    shipStart: vi.fn(),
    shipStop: vi.fn(),
    shipDismiss: vi.fn(),
    shipRun: vi.fn(),
    onShipChanged: vi.fn(),
  },
}));

const SHA = "a".repeat(40);
const proposal = (action: ShipProposal["action"], which: ShipProposal["which"], over: Partial<ShipProposal> = {}): ShipProposal => ({
  action,
  which,
  token: `tok-${action}-${which ?? ""}`,
  version: which === "phone" ? null : "0.1.191",
  build: which === "mac" ? null : 143,
  steps: [{ label: "Mac 0.1.191 drafted and checked", command: `node scripts/release/draft.mjs wait 0.1.191 ${SHA}` }],
  ...over,
});
const card = (over: Partial<Card> = {}): Card => ({
  recipe: { title: "Lantern", hash: "h".repeat(64), trusted: true, commands: [{ id: "draft", label: "Draft", group: "release", track: "mac", command: "node scripts/release/draft.mjs wait {version} {sha}" }] },
  recipeError: null,
  status: {
    title: "Lantern",
    head: SHA,
    lastVersion: "0.1.190",
    published: "0.1.190",
    previous: "0.1.189",
    nextVersion: "0.1.191",
    nextBuild: 143,
    buildFromTags: false,
    changes: [
      { sha: "1".repeat(40), kind: "feat", title: "Only a thread's real ending tells its coordinator", needs: { mac: true, phone: false } },
      { sha: "2".repeat(40), kind: "fix", title: "The phone thing <img src=x onerror=alert(1)>", needs: { mac: true, phone: true } },
    ],
    moreChanges: false,
    needs: { mac: true, phone: true },
    draft: { state: "ready", version: "0.1.191", url: "https://github.com/alyakan/lantern/actions/runs/1", note: "ready" },
    problems: [],
  },
  installed: { version: "0.1.189", dev: false },
  busy: null,
  run: null,
  ship: [proposal("ship", "both"), proposal("ship", "mac"), proposal("ship", "phone")],
  recommended: "both",
  publish: null,
  install: null,
  rollback: null,
  ...over,
});
const runCard = (state: ShipRunCard["view"]["state"], over: Partial<ShipRunCard> = {}): ShipRunCard => ({
  action: "ship",
  which: "both",
  version: "0.1.191",
  build: 143,
  started: Math.floor(Date.now() / 1000) - 130,
  view: {
    state,
    error: state === "failed" ? "Build 143 uploaded to TestFlight failed: it ended with an error (exit 4)" : null,
    steps: [
      { id: "draft", label: "Mac 0.1.191 drafted and checked", state: "done", tail: [], secs: 4, error: null },
      { id: "upload", label: "Build 143 uploaded to TestFlight", state: state === "running" ? "running" : state === "failed" ? "failed" : "done", tail: state === "running" ? ["Uploading… 40%"] : state === "failed" ? ["boom"] : [], secs: 130, error: state === "failed" ? "it ended with an error (exit 4)" : null },
      { id: "process", label: "Apple has processed build 143", state: state === "done" ? "done" : state === "failed" ? "skipped" : "waiting", tail: [], secs: 0, error: null },
    ],
  },
  ...over,
});

let changed: (() => void) | null = null;
beforeEach(() => {
  vi.resetAllMocks();
  changed = null;
  vi.mocked(api.onShipChanged).mockImplementation(async (cb) => {
    changed = cb;
    return () => {};
  });
  vi.mocked(api.shipPrepare).mockResolvedValue("code-1");
  vi.mocked(api.shipStart).mockResolvedValue(undefined);
  vi.mocked(api.shipTrust).mockResolvedValue(undefined);
  vi.mocked(api.shipStop).mockResolvedValue(true);
  vi.mocked(api.shipDismiss).mockResolvedValue(undefined);
});

describe("ShipCard", () => {
  it("shows nothing for a project with no recipe", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ recipe: null, status: null }));
    const { container } = render(<ShipCard folder="/p" />);
    await waitFor(() => expect(api.shipCard).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("asks the user to read and trust a recipe before it offers anything", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ recipe: { title: "Lantern", hash: "h".repeat(64), trusted: false, commands: [{ id: "draft", label: "Draft", group: "release", track: "mac", command: "node scripts/release/draft.mjs wait {version} {sha}" }] }, status: null, ship: [] }));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText("node scripts/release/draft.mjs wait {version} {sha}")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ship both" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Trust this recipe" }));
    await waitFor(() => expect(api.shipTrust).toHaveBeenCalledWith("/p", "h".repeat(64)));
  });

  it("says why the draft isn't ready when a build the tag started is still making it, and why it is blocked when that build went wrong", async () => {
    const base = card();
    const draft = (state: "building" | "failed", note: string) => card({ status: { ...base.status!, draft: { state, version: "0.1.191", url: "https://github.com/alyakan/lantern/actions/runs/9", note } } });
    vi.mocked(api.shipCard).mockResolvedValue(draft("building", "A build the tag v0.1.191 started is still running, and it is making this draft."));
    const { unmount } = render(<ShipCard folder="/p" />);
    expect(await screen.findByText(/A build the tag v0\.1\.191 started is still running/)).toBeInTheDocument();
    unmount();
    vi.mocked(api.shipCard).mockResolvedValue(draft("failed", "A build the tag v0.1.191 started ended with \"failure\", so the draft may be half made. Look at it, and publish by hand if it is right."));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText(/publish by hand if it is right/)).toBeInTheDocument();
  });

  it("lists what changed with the part each needs, and says why both are needed", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card());
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText("Mac 0.1.191 + TestFlight 143")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "What changed" });
    expect(within(list).getByText("Only a thread's real ending tells its coordinator")).toBeInTheDocument();
    expect(within(list).getByText("Mac + phone")).toBeInTheDocument();
    expect(screen.getByText(/Both are needed/)).toBeInTheDocument();
    expect(screen.getByText(/Installed: 0.1.189/)).toBeInTheDocument();
    expect(screen.getByText("Draft built ✓")).toBeInTheDocument();
  });

  it("shows a commit title as text, never as markup", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card());
    const { container } = render(<ShipCard folder="/p" />);
    expect(await screen.findByText(/The phone thing/)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("starts nothing on the first press: it shows the exact commands and starts only on Start, carrying the token and no command", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card());
    render(<ShipCard folder="/p" />);
    fireEvent.click(await screen.findByRole("button", { name: "Ship both" }));
    expect(api.shipStart).not.toHaveBeenCalled();
    expect(api.shipPrepare).not.toHaveBeenCalled();
    expect(screen.getByText(`node scripts/release/draft.mjs wait 0.1.191 ${SHA}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(api.shipStart).toHaveBeenCalledWith("/p", "ship", "both", "tok-ship-both", "code-1"));
    // The code is asked for when the person confirms, for the offer they confirmed, and the start carries it.
    expect(api.shipPrepare).toHaveBeenCalledWith("/p", "tok-ship-both");
    expect(vi.mocked(api.shipPrepare).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.shipStart).mock.invocationCallOrder[0]);
    expect(vi.mocked(api.shipStart).mock.calls[0]).toHaveLength(5);
  });

  it("can be cancelled from the confirm", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card());
    render(<ShipCard folder="/p" />);
    fireEvent.click(await screen.findByRole("button", { name: "TestFlight only" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(api.shipStart).not.toHaveBeenCalled();
  });

  it("puts the recommended release first and the others after it", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ recommended: "phone" }));
    render(<ShipCard folder="/p" />);
    const buttons = (await screen.findAllByRole("button")).map((b) => b.textContent);
    expect(buttons.indexOf("TestFlight only")).toBeLessThan(buttons.indexOf("Ship both"));
  });

  it("disables every release while another one holds the lock, and says who", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ busy: "Another release is running: installing Lantern. Wait for it to finish." }));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText(/Another release is running/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ship both" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mac only" })).toBeDisabled();
  });

  it("shows a running release step by step, with what the running step prints, and Stop", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ run: runCard("running") }));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText("Shipping Mac 0.1.191 + TestFlight 143")).toBeInTheDocument();
    expect(screen.getByText("Build 143 uploaded to TestFlight")).toBeInTheDocument();
    expect(screen.getByLabelText("What it printed")).toHaveTextContent("Uploading… 40%");
    expect(screen.getByText(/Releases locked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(api.shipStop).toHaveBeenCalledWith("/p");
  });

  it("offers Publish and Install when a release has finished well, each behind its own confirm", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ run: runCard("done"), publish: proposal("publish", null, { steps: [{ label: "Publish 0.1.191", command: `node scripts/release/draft.mjs publish 0.1.191 ${SHA}` }] }) }));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText("Mac 0.1.191 + TestFlight 143 is ready")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(api.shipStart).not.toHaveBeenCalled();
    expect(screen.getByText(/nothing is rebuilt/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(api.shipStart).toHaveBeenCalledWith("/p", "publish", null, "tok-publish-", "code-1"));
  });

  it("shows a failed step with what it printed and why, and a Dismiss", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ run: runCard("failed") }));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText(/exit 4/, { selector: ".rel-error" })).toBeInTheDocument();
    expect(screen.getByLabelText("What it printed")).toHaveTextContent("boom");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(api.shipDismiss).toHaveBeenCalledWith("/p");
  });

  it("follows a run when the Mac says it moved, and reads everything again when it ends", async () => {
    vi.mocked(api.shipCard).mockResolvedValueOnce(card({ run: runCard("running") })).mockResolvedValue(card({ run: runCard("done") }));
    vi.mocked(api.shipRun).mockResolvedValue(runCard("done"));
    render(<ShipCard folder="/p" />);
    await screen.findByText("Shipping Mac 0.1.191 + TestFlight 143");
    await act(async () => changed?.());
    await waitFor(() => expect(api.shipCard).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Mac 0.1.191 + TestFlight 143 is ready")).toBeInTheDocument();
  });

  it("offers a rollback to the release before, with its own confirm that says who stays on the bad one", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ rollback: proposal("rollback", null, { version: "0.1.190", steps: [{ label: "Hold back 0.1.190", command: "node scripts/release/draft.mjs hold-back 0.1.190" }] }) }));
    render(<ShipCard folder="/p" />);
    fireEvent.click(await screen.findByRole("button", { name: "Roll back to 0.1.190" }));
    expect(screen.getByText(/Anyone who already updated stays on 0.1.190/)).toBeInTheDocument();
  });

  it("says plainly that a dev build's version is not a release", async () => {
    vi.mocked(api.shipCard).mockResolvedValue(card({ installed: { version: "0.1.190", dev: true } }));
    render(<ShipCard folder="/p" />);
    expect(await screen.findByText(/a dev build/)).toBeInTheDocument();
  });
});
