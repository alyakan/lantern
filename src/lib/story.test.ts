import { describe, expect, it } from "vitest";
import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import { bytesText, mergeSheet, modelName, storyAgo, storyHeader, testsLine, threadForShortcut } from "./story";

const MIN = 60000;

function story(over: Partial<RemoteThreadStory> = {}): RemoteThreadStory {
  return {
    slot: "w1",
    name: "Login form",
    goal: "Build the login form",
    started_ms: null,
    model: null,
    branch: null,
    base: null,
    steps: [],
    tests: [],
    files_changed: null,
    added: null,
    removed: null,
    images: [],
    merge: null,
    tidy_bytes: null,
    ...over,
  };
}

describe("storyAgo", () => {
  it("says it in minutes, hours and days", () => {
    const now = 100 * 24 * 60 * MIN;
    expect(storyAgo(now - 20_000, now)).toBe("just now");
    expect(storyAgo(now - 14 * MIN, now)).toBe("14 min ago");
    expect(storyAgo(now - 3 * 60 * MIN, now)).toBe("3 h ago");
    expect(storyAgo(now - 2 * 24 * 60 * MIN, now)).toBe("2 d ago");
  });
  it("never goes negative when the clocks differ", () => {
    expect(storyAgo(5000, 1000)).toBe("just now");
  });
});

describe("modelName", () => {
  it("names a Claude model as a person would", () => {
    expect(modelName("claude-sonnet-5-5")).toBe("Sonnet 5.5");
    expect(modelName("claude-fable-5-2")).toBe("Fable 5.2");
    expect(modelName("claude-opus-5-5")).toBe("Opus 5.5");
  });
  it("leaves a name it does not know as it is", () => {
    expect(modelName("gpt-9")).toBe("gpt-9");
    expect(modelName("sonnet")).toBe("sonnet");
  });
});

describe("bytesText", () => {
  it("rounds to a size a person reads", () => {
    expect(bytesText(12)).toBe("12 bytes");
    expect(bytesText(12_000)).toBe("12 KB");
    expect(bytesText(310_000_000)).toBe("310 MB");
    expect(bytesText(4_200_000_000)).toBe("4.2 GB");
  });
});

describe("testsLine", () => {
  it("shows failures only when there are some", () => {
    expect(testsLine({ framework: "vitest", passed: 4, failed: 0 })).toEqual({ text: "vitest 4 passed", failed: false });
    expect(testsLine({ framework: "cargo", passed: 4, failed: 2 })).toEqual({ text: "cargo 4 passed, 2 failed", failed: true });
  });

  it("says nothing for a run that counted nothing", () => {
    expect(testsLine({ framework: "swift", passed: 0, failed: 0 })).toBeNull();
  });
});

describe("storyHeader", () => {
  const steps = [
    { content: "Write it", status: "completed", active_form: "Writing it" },
    { content: "Test it", status: "in_progress", active_form: "Testing it" },
    { content: "Ship it", status: "pending", active_form: "Shipping it" },
  ];

  it("marks done, current and pending steps, and says the current one as it is being done", () => {
    const h = storyHeader(story({ steps }), 0);
    expect(h.steps.map((s) => s.state)).toEqual(["done", "current", "pending"]);
    expect(h.steps[1].text).toBe("Testing it");
    expect(h.stepsLine).toBe("1 of 3 steps");
  });

  it("with none marked in progress, the first not done is the current one", () => {
    const h = storyHeader(story({ steps: steps.map((s) => ({ ...s, status: s.status === "completed" ? "completed" : "pending" })) }), 0);
    expect(h.steps.map((s) => s.state)).toEqual(["done", "current", "pending"]);
  });

  it("has no steps line and no steps without a checklist", () => {
    const h = storyHeader(story(), 0);
    expect(h.steps).toEqual([]);
    expect(h.stepsLine).toBeNull();
  });

  it("says when it started, on what model, and what its branch changes", () => {
    const now = 50 * MIN;
    const h = storyHeader(story({ started_ms: now - 14 * MIN, model: "claude-sonnet-5-5", branch: "lantern/login", files_changed: 3, added: 41, removed: 7 }), now);
    expect(h.started).toBe("Started 14 min ago");
    expect(h.model).toBe("Sonnet 5.5");
    expect(h.branch).toBe("lantern/login");
    expect(h.changes).toBe("3 files · +41 −7");
  });

  it("leaves out what it does not know", () => {
    const h = storyHeader(story(), 0);
    expect([h.started, h.model, h.branch, h.changes]).toEqual([null, null, null, null]);
  });

  it("says one file in the singular", () => {
    expect(storyHeader(story({ files_changed: 1, added: 2, removed: 0 }), 0).changes).toBe("1 file · +2 −0");
  });

  it("lists the latest test counts and the pictures by id", () => {
    const h = storyHeader(story({ tests: [{ framework: "vitest", passed: 9, failed: 1 }], images: [{ id: "a1", name: "home.png" }] }), 0);
    expect(h.tests).toEqual([{ text: "vitest 9 passed, 1 failed", failed: true }]);
    expect(h.pictures).toEqual(["a1"]);
  });
});

describe("mergeSheet", () => {
  const merge = {
    state: "open",
    into: "main",
    summary: "Adds the form.",
    commits: 2,
    files: [
      { path: "a.ts", added: 10, removed: 1 },
      { path: "b.ts", added: 5, removed: 0 },
    ],
    uncommitted: 0,
    verdict: null,
    token: "00aa11bb22cc33dd",
    tests: null,
  };

  it("is nothing before the branch was proposed", () => {
    expect(mergeSheet(story())).toBeNull();
  });

  it("adds up what changed against main", () => {
    const m = mergeSheet(story({ merge }))!;
    expect(m.state).toBe("open");
    expect(m.changes).toBe("2 commits · 2 files · +15 −1");
    expect(m.into).toBe("main");
    expect(m.loose).toBeNull();
  });

  it("shows a few files and counts the rest", () => {
    const files = Array.from({ length: 9 }, (_, i) => ({ path: `f${i}.ts`, added: 1, removed: 1 }));
    const m = mergeSheet(story({ merge: { ...merge, files } }))!;
    expect(m.files).toHaveLength(6);
    expect(m.moreFiles).toBe(3);
  });

  it("warns about loose work that will be committed with it", () => {
    expect(mergeSheet(story({ merge: { ...merge, uncommitted: 1 } }))!.loose).toBe("1 file of loose work will be committed with it.");
    expect(mergeSheet(story({ merge: { ...merge, uncommitted: 3 } }))!.loose).toBe("3 files of loose work will be committed with it.");
  });

  it("flags failed tests so merging asks once more", () => {
    const ok = mergeSheet(story({ merge, tests: [{ framework: "cargo", passed: 3, failed: 0 }] }))!;
    const bad = mergeSheet(story({ merge, tests: [{ framework: "cargo", passed: 3, failed: 1 }] }))!;
    expect(ok.testsFailed).toBe(false);
    expect(bad.testsFailed).toBe(true);
  });

  it("carries the reviewer's verdict only when there is one", () => {
    expect(mergeSheet(story({ merge }))!.verdict).toBeNull();
    expect(mergeSheet(story({ merge: { ...merge, verdict: "Looks right; one nit." } }))!.verdict).toBe("Looks right; one nit.");
  });

  it("after a merge says what tidying up frees, and not before", () => {
    expect(mergeSheet(story({ merge, tidy_bytes: 4_200_000_000 }))!.tidy).toBeNull();
    const merged = mergeSheet(story({ merge: { ...merge, state: "merged" }, tidy_bytes: 4_200_000_000 }))!;
    expect(merged.state).toBe("merged");
    expect(merged.tidy).toBe("Removing its worktree, branch and build folders frees about 4.2 GB.");
  });

  it("knows a declined proposal", () => {
    expect(mergeSheet(story({ merge: { ...merge, state: "declined" } }))!.state).toBe("declined");
  });
});

describe("threadForShortcut", () => {
  it("opens the coordinator on 0 and the threads on 1 to 6, in the order of the line", () => {
    const threads = ["w3", "w1", "w2"];
    expect(threadForShortcut(0, "main", threads)).toBe("main");
    expect(threadForShortcut(1, "main", threads)).toBe("w3");
    expect(threadForShortcut(3, "main", threads)).toBe("w2");
  });
  it("does nothing for a thread that is not there", () => {
    expect(threadForShortcut(4, "main", ["w1"])).toBeNull();
  });
});
