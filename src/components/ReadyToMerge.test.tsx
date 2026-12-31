import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import { api } from "../api";
import { NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { REVEAL_CARD } from "../lib/inlineCards";
import type { MergeProposal } from "../store";
import { ReadyToMerge } from "./ReadyToMerge";
import { ThreadStory } from "./ThreadStory";

vi.mock("../api", async (orig) => {
  const real = await orig<typeof import("../api")>();
  return { ...real, api: { ...real.api, threadPicture: vi.fn(() => Promise.resolve({ media_type: "image/png", data: "AAAA" })), threadStory: vi.fn(() => Promise.reject("no")) } };
});

const proposal: MergeProposal = {
  worker: "w1",
  thread: "uuid-login",
  name: "Login form",
  branch: "lantern/login-form",
  into: "main",
  summary: "Adds the form.",
  commits: 3,
  files: [
    { path: "src/LoginForm.tsx", added: 84, removed: 0 },
    { path: "src/App.tsx", added: 2, removed: 1 },
  ],
  uncommitted: 0,
  loose: [],
  status: "open",
  problem: null,
  attempts: 0,
};

const story = (over: Partial<RemoteThreadStory> = {}): RemoteThreadStory => ({
  slot: "w1",
  name: "Login form",
  goal: "Build the login form",
  started_ms: Date.now() - 14 * 60000,
  model: "claude-sonnet-5-5",
  branch: "lantern/login-form",
  base: "main",
  steps: [
    { content: "Write it", status: "completed", active_form: "Writing it" },
    { content: "Test it", status: "in_progress", active_form: "Testing it" },
    { content: "Ship it", status: "pending", active_form: "Shipping it" },
  ],
  tests: [{ framework: "vitest", passed: 9, failed: 0 }],
  files_changed: 2,
  added: 86,
  removed: 1,
  images: [{ id: "a1", name: "login.png" }],
  merge: { state: "open", into: "main", summary: "Adds the form.", commits: 3, files: proposal.files, uncommitted: 0, verdict: null, token: "00aa11bb22cc33dd", tests: null },
  tidy_bytes: null,
  ...over,
});

const actions = (over: Partial<NodeActions> = {}): NodeActions =>
  ({
    send: vi.fn(), approveMerge: vi.fn(), declineMerge: vi.fn(() => Promise.resolve()), reviewMerge: vi.fn(),
    closeCheck: vi.fn(() => Promise.resolve({ worktree: true, branch: null, uncommitted: 0, unmerged_commits: 0 })), closeWorker: vi.fn(() => Promise.resolve()),
    tidyCheck: vi.fn(() => Promise.resolve({ worker: "w1", worktree: true, branch: null, uncommitted: 0, unmerged_commits: 0, working: false })), tidy: vi.fn(() => Promise.resolve(true)),
    ...over,
  }) as unknown as NodeActions;

/** Each its own proposal: one put off stays so. */
let at = 0;
const card = () => screen.getByRole("region", { name: /^(Ready to merge|Merged|Not yet): Login form$/ });

/** The card in a chat, with its details open unless `shut`. */
const show = (p: MergeProposal, s: RemoteThreadStory | null, a = actions(), shut = false) => {
  const ui = (pp: MergeProposal) => (
    <NodeActionsContext.Provider value={a}>
      <ReadyToMerge proposal={pp} story={s} />
    </NodeActionsContext.Provider>
  );
  const r = render(ui({ at: ++at, ...p }));
  if (!shut && p.status === "open") fireEvent.click(screen.getByRole("button", { name: "Details" }));
  return { a, update: (pp: MergeProposal) => r.rerender(ui(pp)) };
};

afterEach(cleanup);

describe("the Ready to merge card", () => {
  it("shows what changed, the tests it reported and its pictures", async () => {
    show(proposal, story());
    // Part of the conversation: nothing opens over it.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(card()).toBeTruthy();
    expect(screen.getByText(/3 commits · 2 files/)).toBeTruthy();
    expect(screen.getByText("+86")).toBeTruthy();
    expect(screen.getByText("src/LoginForm.tsx")).toBeTruthy();
    expect(screen.getByText(/vitest 9 passed/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("img", { name: "login.png" })).toBeTruthy());
  });

  it("closes a picture opened from it on Escape, and hands the keyboard back to its thumbnail", async () => {
    show(proposal, story());
    const thumb = await screen.findByRole("button", { name: "Open login.png full size" });
    fireEvent.click(thumb);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Picture 1 of 1" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Picture 1 of 1" })).toBeNull();
    expect(card()).toBeTruthy();
    expect(document.activeElement).toBe(thumb);
  });

  it("keeps an open picture open when a refresh of the story lists none", async () => {
    const sheet = (s: RemoteThreadStory) => (
      <NodeActionsContext.Provider value={actions()}>
        <ReadyToMerge proposal={proposal} story={s} onClose={() => {}} />
      </NodeActionsContext.Provider>
    );
    const view = render(sheet(story()));
    fireEvent.click(await screen.findByRole("button", { name: "Open login.png full size" }));
    view.rerender(sheet(story({ images: [] })));
    expect(screen.getByRole("dialog", { name: "Picture 1 of 1" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Proof" })).toBeNull();
  });

  it("leaves out the tests, the pictures and the reviewer when there are none", () => {
    show(proposal, story({ tests: [], images: [] }));
    expect(screen.queryByRole("region", { name: "Tests" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Proof" })).toBeNull();
    expect(screen.queryByRole("region", { name: "The reviewer" })).toBeNull();
  });

  it("shows the reviewer's verdict when the coordinator recorded one", () => {
    show({ ...proposal, verdict: "Looks right; one nit about naming." }, story());
    expect(screen.getByRole("region", { name: "The reviewer" }).textContent).toContain("one nit about naming");
  });

  it("formats the summary and the reviewer's prose, and leaves names and paths as they are", () => {
    const container = document.body;
    show({ ...proposal, summary: "Adds **retries** to `fetch`.\n\nRenames __init__.py too.", verdict: "Looks *right*." }, story());
    const summary = container.querySelector(".rtm-summary")!;
    expect([...summary.querySelectorAll(".agent-p")].map((p) => p.textContent)).toEqual(["Adds retries to fetch.", "Renames __init__.py too."]);
    expect(summary.querySelector("strong")?.textContent).toBe("retries");
    expect(container.querySelector(".rtm-verdict em")?.textContent).toBe("right");
    expect(container.querySelector(".rtm-file .agent-p, .rtm-name .agent-p, .rtm-tests .agent-p")).toBeNull();
  });

  it("merges to main through the merge approval", async () => {
    vi.spyOn(api, "mergeTestsInfo").mockResolvedValue({ project: "/repo", detected: null, running: null, last: null });
    const { a } = show(proposal, story());
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Merge to main" }));
    expect(a.approveMerge).toHaveBeenCalledWith("w1");
  });

  it("sends a note back to the thread, and folds to a line that says so", () => {
    const { a } = show(proposal, story());
    fireEvent.click(screen.getByRole("button", { name: "Send back…" }));
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("What should it change?"), { target: { value: "  Use the shared button.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(a.send).toHaveBeenCalledWith("w1", "Use the shared button.");
    expect(card().textContent).toContain("Login form · Sent back");
    expect(a.approveMerge).not.toHaveBeenCalled();
  });

  it("Later folds it to a line, also when the chat is come back to, and Open brings it back with all its buttons", () => {
    const later = { ...proposal, at: ++at };
    const { a } = show(later, story(), actions(), true);
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(card().textContent).toBe("Login form · Ready to mergeOpen");
    expect(a.approveMerge).not.toHaveBeenCalled();
    expect(a.send).not.toHaveBeenCalled();
    cleanup();
    show(later, story(), actions(), true);
    expect(screen.queryByRole("button", { name: "Merge to main" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(["Merge to main", "Send back…", "Later", "Details"].map((name) => screen.getByRole("button", { name }).textContent)).toHaveLength(4);
  });

  it("comes back whole when a merge put off has a problem, or it is asked for from elsewhere", () => {
    const { update } = show(proposal, story(), actions(), true);
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    act(() => void card().dispatchEvent(new CustomEvent(REVEAL_CARD, { bubbles: true })));
    expect(screen.getByRole("button", { name: "Merge to main" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    update({ ...proposal, at, problem: "Conflicts with main in src/App.tsx." });
    expect(screen.getByRole("alert").textContent).toContain("Conflicts with main");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("opened from a list it has its details, and a way to close it", () => {
    const onClose = vi.fn();
    render(
      <NodeActionsContext.Provider value={actions()}>
        <ReadyToMerge proposal={proposal} story={story()} onClose={onClose} />
      </NodeActionsContext.Provider>,
    );
    expect(screen.getByText("src/LoginForm.tsx")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("after a merge offers to tidy up, says what that frees, and removes the worktree on a yes", async () => {
    const { a } = show({ ...proposal, status: "merged" }, story({ merge: { ...story().merge!, state: "merged" }, tidy_bytes: 4_200_000_000 }));
    expect(screen.getByText(/Merged Login form into main/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tidy up" }).title).toMatch(/frees about 4\.2 GB/);
    expect(screen.queryByRole("button", { name: "Merge to main" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    });
    await waitFor(() => expect(a.tidy).toHaveBeenCalledWith(expect.objectContaining({ worker: "w1", status: "merged" }), undefined));
    expect(await screen.findByText(/and tidied it up/)).toBeTruthy();
  });

  it("asks before tidying up over work that would be lost", async () => {
    const a = actions({ tidyCheck: vi.fn(() => Promise.resolve({ worker: "w1", worktree: true, branch: null, uncommitted: 2, unmerged_commits: 0, working: false })) });
    show({ ...proposal, status: "merged" }, story(), a);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    });
    expect(await screen.findByRole("alertdialog", { name: "Tidy up Login form?" })).toBeTruthy();
    expect(a.tidy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(a.tidy).not.toHaveBeenCalled();
  });

  it("tidies nothing once its thread is gone, whoever has its short id now", async () => {
    const a = actions({ tidyCheck: vi.fn(() => Promise.resolve(null)) });
    show({ ...proposal, status: "merged" }, story(), a);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    });
    expect(screen.getByText(/Its thread is already gone/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tidy up" })).toBeNull();
    expect(a.tidy).not.toHaveBeenCalled();
    expect(a.closeWorker).not.toHaveBeenCalled();
  });

  it("says a declined proposal was declined", () => {
    show({ ...proposal, status: "declined" }, story());
    expect(screen.getByText(/You said not yet/)).toBeTruthy();
  });
});

describe("a thread's story header", () => {
  const parent = { slot: "lead", title: "Native app" };

  it("names where it belongs with a way back, then what it is for and where it has got to", () => {
    const onOpenParent = vi.fn();
    render(<ThreadStory slot="w1" parent={parent} onOpenParent={onOpenParent} story={story()} />);
    fireEvent.click(screen.getByRole("button", { name: "Native app" }));
    expect(onOpenParent).toHaveBeenCalledWith("lead");
    expect(screen.getByRole("heading", { name: "Build the login form" })).toBeTruthy();
    expect(screen.getByText("Started 14 min ago · Sonnet 5.5")).toBeTruthy();
    expect(screen.getByText("lantern/login-form")).toBeTruthy();
    expect(screen.getByText("1 of 3 steps")).toBeTruthy();
    expect(screen.getByText("Testing it").closest("li")!.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("vitest 9 passed")).toBeTruthy();
    expect(screen.getByText("2 files · +86 −1")).toBeTruthy();
  });

  it("draws its chevron and never uses a ‹ or › glyph", () => {
    const { container } = render(<ThreadStory slot="w1" parent={parent} onOpenParent={() => {}} story={story()} />);
    expect(container.querySelector(".story-chev")).toBeTruthy();
    expect(container.textContent).not.toMatch(/[‹›]/);
  });

  it("with no checklist has no steps and no steps line", () => {
    render(<ThreadStory slot="w1" parent={parent} onOpenParent={() => {}} story={story({ steps: [] })} />);
    expect(screen.queryByText(/steps$/)).toBeNull();
  });

  it("opens a picture full size and closes it again", async () => {
    render(<ThreadStory slot="w1" parent={parent} onOpenParent={() => {}} story={story()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open login.png full size" }));
    expect(screen.getByRole("dialog", { name: "Picture 1 of 1" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the way to the card only when asked to", () => {
    const onClick = vi.fn();
    const { rerender } = render(<ThreadStory slot="w1" parent={parent} onOpenParent={() => {}} story={story()} />);
    expect(screen.queryByRole("button", { name: "Ready to merge" })).toBeNull();
    rerender(<ThreadStory slot="w1" parent={parent} onOpenParent={() => {}} story={story()} ready={{ label: "Ready to merge", onClick }} />);
    fireEvent.click(screen.getByRole("button", { name: "Ready to merge" }));
    expect(onClick).toHaveBeenCalled();
  });

  it("draws nothing until the story arrives", () => {
    const { container } = render(<ThreadStory slot="w1" parent={parent} onOpenParent={() => {}} story={null} />);
    expect(container.textContent).toBe("");
  });
});
