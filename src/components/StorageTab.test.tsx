import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StorageTab, suggestedCount } from "./StorageTab";
import { api } from "../api";
import type { StorageItem, StorageView } from "../types";

vi.mock("../api", () => ({ api: { storageScan: vi.fn(), storageCancel: vi.fn(), storageDelete: vi.fn(), menubarStats: vi.fn() } }));

const item = (id: string, over: Partial<StorageItem> = {}): StorageItem => ({
  id, kind: "cache", name: id, path: `/p/${id}`, bytes: 2_000_000_000, risk: "safe", removal: "permanent", note: "regenerates", warning: null, ticked: false, idle_days: 12, within: null, suggestion: null, shared: false, ...over,
});
const view = (over: Partial<StorageView> = {}): StorageView => ({ items: [], scanning: false, progress: "", scanned_at: Date.now() - 60_000, free_bytes: 8_300_000_000, total_bytes: 494_000_000_000, purgeable_bytes: 2_600_000_000, snapshots: 0, notes: [], deleting: false, ...over });

beforeEach(() => {
  vi.mocked(api.storageScan).mockResolvedValue(true);
  vi.mocked(api.storageDelete).mockResolvedValue([]);
  // No live reading unless a test gives one: the view's own figures stand.
  vi.mocked(api.menubarStats).mockReturnValue(new Promise(() => {}));
});

const GB = 1_000_000_000;
// A spread of the kinds: 50 / 30 / 15 / 5 percent of 20 GB.
const spread = [
  item("wt", { kind: "worktree", removal: "worktree", name: "app/wt-1", bytes: 10 * GB }),
  item("nm", { kind: "build_output", name: "web/node_modules", bytes: 6 * GB, ticked: true }),
  item("c", { kind: "cache", name: "Xcode DerivedData", bytes: 3 * GB }),
  item("t", { kind: "trash", name: "Trash", bytes: 1 * GB, ticked: true }),
];

describe("StorageTab", () => {
  it("offers a first scan, and says nothing is deleted until you tick it", () => {
    render(<StorageTab view={view({ scanned_at: null })} onAsk={null} />);
    expect(screen.getByText(/8\.3 GB free/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing is deleted until you tick it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Scan this Mac" }));
    expect(api.storageScan).toHaveBeenCalled();
  });

  it("shows the disk in one line: free of total, and free after deleting what is selected", () => {
    const items = [item("a", { ticked: true, bytes: 10 * GB }), item("b", { bytes: 5 * GB }), item("copy", { kind: "temp", ticked: true, shared: true, bytes: 1 * GB })];
    render(<StorageTab view={view({ items, free_bytes: 20 * GB, total_bytes: 500 * GB, purgeable_bytes: 3 * GB })} onAsk={null} />);
    const disk = screen.getByRole("region", { name: "Disk" });
    expect(disk.querySelector(".storage-hero-used")).toHaveTextContent("20.0 GB free of 500.0 GB → up to 31.0 GB after deleting");
    expect(within(disk).getByText("16.0 GB found to clear")).toBeInTheDocument();
    expect(screen.getByText(/3\.0 GB more is purgeable/)).toBeInTheDocument();
    // A copy that may share its space makes the selection an upper bound.
    expect(screen.getByText(/2 selected · frees up to 11\.0 GB/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete 11.0 GB…" })).toBeEnabled();
    // Unticking changes the numbers at once; with nothing selected, there's no "after".
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete copy" }));
    expect(disk.querySelector(".storage-hero-used")).toHaveTextContent("20.0 GB free of 500.0 GB → 30.0 GB after deleting");
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete a" }));
    expect(disk.querySelector(".storage-hero-used")).toHaveTextContent(/^20\.0 GB free of 500\.0 GB$/);
    expect(screen.getByText(/Nothing selected/)).toBeInTheDocument();
  });

  it("reads the disk's free space again every few seconds while open, not only when a scan or a delete ends", async () => {
    vi.useFakeTimers();
    try {
      let free = 20 * GB;
      vi.mocked(api.menubarStats).mockImplementation(async () => ({ ram: null, disk_free: free, disk_total: 500 * GB }));
      render(<StorageTab view={view({ items: [item("a")], free_bytes: 8 * GB, total_bytes: 500 * GB })} onAsk={null} />);
      const freeNow = () => document.querySelector(".storage-hero-used strong")!.textContent;
      await act(async () => {});
      expect(freeNow()).toBe("20.0 GB");
      free = 12 * GB;
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(freeNow()).toBe("12.0 GB");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says nothing of purgeable until a scan measured it, and selects every safe item at once", () => {
    const items = [item("a"), item("b", { kind: "archive", risk: "review", warning: "symbols" }), item("c", { kind: "temp" }), item("fresh", { kind: "build_output", warning: "Changed 0 day(s) ago: you may be working in this project." })];
    render(<StorageTab view={view({ items, purgeable_bytes: null })} onAsk={null} />);
    expect(screen.queryByText(/purgeable/)).toBeNull();
    expect(screen.getByRole("region", { name: "Xcode archives" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Temporary folder" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select all safe" }));
    expect(screen.getByRole("checkbox", { name: "Delete a" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Delete c" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Delete b" })).not.toBeChecked();
    // Safe, but the scan said it is being worked in: left for the user to tick.
    expect(screen.getByRole("checkbox", { name: "Delete fresh" })).not.toBeChecked();
  });

  it("lists items by group with what the scan ticked, Claude's reason, and folds away a blocked one that can't be ticked", () => {
    const items = [
      item("wt", { kind: "worktree", removal: "worktree", name: "app/wt-1", ticked: true }),
      item("busy", { kind: "worktree", removal: "worktree", risk: "blocked", warning: "2 uncommitted changes that exist nowhere else." }),
      item("nm", { kind: "build_output", name: "web/node_modules", suggestion: "old project, 40 days idle" }),
    ];
    render(<StorageTab view={view({ items })} onAsk={null} />);
    expect(screen.getByRole("region", { name: "Git worktrees" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Build output" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Delete app/wt-1" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Delete web/node_modules" })).toBeChecked();
    expect(screen.getByText(/old project, 40 days idle/)).toHaveTextContent("Claude old project, 40 days idle");
    // What can't be deleted is folded under its group, and not counted in what was found.
    expect(screen.queryByRole("checkbox", { name: "Delete busy" })).toBeNull();
    expect(screen.getByText("4.0 GB found to clear")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /1 can't be deleted/ }));
    expect(screen.getByRole("checkbox", { name: "Delete busy" })).toBeDisabled();
    expect(screen.getByText(/Can't be deleted: 2 uncommitted changes/)).toBeInTheDocument();
    expect(screen.getByText(/2 selected · frees 4\.0 GB/)).toBeInTheDocument();
  });

  it("deletes the ticked ids after a confirmation, and says what was freed and what was refused", async () => {
    const items = [item("a", { ticked: true }), item("b"), item("r", { kind: "repo", removal: "trash", ticked: true, bytes: 1_000_000_000 })];
    vi.mocked(api.storageDelete).mockResolvedValue([
      { id: "a", name: "a", ok: true, freed: 2_000_000_000, error: null },
      { id: "r", name: "r", ok: false, freed: 0, error: "It has stashed changes." },
    ]);
    render(<StorageTab view={view({ items })} onAsk={null} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete b" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete a" }));
    fireEvent.click(screen.getByRole("button", { name: /^Delete.*…$/ }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/1 will be deleted for good/)).toBeInTheDocument();
    expect(within(dialog).getByText(/1 \(1\.0 GB\) will be moved to the Trash/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.storageDelete).toHaveBeenCalledWith(["b", "r"]));
    expect(await screen.findByText("Freed 2.0 GB.")).toBeInTheDocument();
    expect(screen.getByText("r: It has stashed changes.")).toBeInTheDocument();
  });

  it("names, in the confirmation, what Claude suggested and what needs a judgement, but not plain regenerable files", () => {
    const items = [
      item("plain", { ticked: true }),
      item("rt", { kind: "simulator", name: "iOS 16.4 simulator runtime", risk: "review", warning: "Last used 50 day(s) ago; downloading it again takes a while." }),
      item("pick", { name: "web/node_modules", suggestion: "idle 40 days" }),
    ];
    render(<StorageTab view={view({ items })} onAsk={null} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete iOS 16.4 simulator runtime" }));
    fireEvent.click(screen.getByRole("button", { name: /^Delete.*…$/ }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/Look at these first/)).toBeInTheDocument();
    expect(within(dialog).getByText("iOS 16.4 simulator runtime")).toBeInTheDocument();
    expect(within(dialog).getByText("web/node_modules")).toBeInTheDocument();
    expect(within(dialog).queryByText("plain")).toBeNull();
  });

  it("keeps the user's choices over what the scan ticked, and Claude's picks tick only those", () => {
    const items = [item("a", { ticked: true }), item("b", { suggestion: "idle" })];
    render(<StorageTab view={view({ items })} onAsk={null} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Delete a" }));
    expect(screen.getByRole("checkbox", { name: "Delete a" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /Claude's picks \(1\)/ }));
    expect(screen.getByRole("checkbox", { name: "Delete b" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Delete a" })).not.toBeChecked();
  });

  it("explains local snapshots, and Ask Claude waits while a turn is running", () => {
    const onAsk = vi.fn();
    const { rerender } = render(<StorageTab view={view({ snapshots: 2, items: [item("a")] })} onAsk={onAsk} />);
    expect(screen.getByText(/2 local Time Machine snapshots exist/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask Claude" }));
    expect(onAsk).toHaveBeenCalled();
    rerender(<StorageTab view={view({ items: [item("a")] })} onAsk={onAsk} busy />);
    expect(screen.getByRole("button", { name: "Ask Claude" })).toBeDisabled();
  });

  it("shows scan progress and offers Stop instead of Rescan while it runs", () => {
    render(<StorageTab view={view({ scanning: true, progress: "Measured 10 of 40 places", items: [item("a")] })} onAsk={null} />);
    expect(screen.getByText("Measured 10 of 40 places")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rescan" })).toBeNull();
  });

  describe("the list of kinds", () => {
    it("lists each kind that can be cleared, biggest first, with its colour and size", () => {
      render(<StorageTab view={view({ items: spread })} onAsk={null} />);
      const kinds = screen.getByRole("list", { name: "Storage kinds" });
      expect(within(kinds).getAllByRole("button").map((b) => b.textContent)).toEqual(["Git worktrees10.0 GB", "Build output6.0 GB", "Caches and logs3.0 GB", "Trash1.0 GB"]);
      expect(within(kinds).getByRole("button", { name: /Build output/ }).style.getPropertyValue("--kind")).toBe("var(--storage-3)");
    });

    it("goes to the kind's list when pressed", () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      render(<StorageTab view={view({ items: spread })} onAsk={null} />);
      fireEvent.click(within(screen.getByRole("list", { name: "Storage kinds" })).getByRole("button", { name: /Caches and logs/ }));
      expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByRole("region", { name: "Caches and logs" }));
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });

    it("is not drawn when nothing was found", () => {
      render(<StorageTab view={view({ items: [] })} onAsk={null} />);
      expect(screen.queryByRole("list", { name: "Storage kinds" })).toBeNull();
    });
  });

  describe("selecting rows", () => {
    const box = (name: string) => screen.getByRole("checkbox", { name: `Delete ${name}` });
    const rows = [item("a"), item("b"), item("blocked", { risk: "blocked", warning: "in use" }), item("c"), item("d"), item("e")];

    it("ticks a row from anywhere on it", () => {
      render(<StorageTab view={view({ items: rows })} onAsk={null} />);
      fireEvent.click(within(box("b").closest("li")!).getByText("b"));
      expect(box("b")).toBeChecked();
      expect(box("b").closest("li")).toHaveClass("ticked");
    });

    it("shift-click ticks every row from the one clicked last, skipping one that can't be deleted", () => {
      render(<StorageTab view={view({ items: rows })} onAsk={null} />);
      fireEvent.click(box("a"));
      fireEvent.click(box("d"), { shiftKey: true });
      expect(["a", "b", "c", "d"].map((n) => (box(n) as HTMLInputElement).checked)).toEqual([true, true, true, true]);
      expect(box("e")).not.toBeChecked();
      fireEvent.click(screen.getByRole("button", { name: /1 can't be deleted/ }));
      expect(box("blocked")).not.toBeChecked();
      expect(screen.getByText(/4 selected/)).toBeInTheDocument();
    });

    it("shift-click on a ticked row unticks the range, upwards too", () => {
      render(<StorageTab view={view({ items: rows.map((i) => ({ ...i, ticked: i.risk !== "blocked" })) })} onAsk={null} />);
      fireEvent.click(box("e"));
      fireEvent.click(box("b"), { shiftKey: true });
      expect(["a", "b", "c", "d", "e"].map((n) => (box(n) as HTMLInputElement).checked)).toEqual([true, false, false, false, false]);
    });

    it("says shift-click selects a range until a few are selected", () => {
      render(<StorageTab view={view({ items: rows })} onAsk={null} />);
      expect(screen.getByText(/Shift-click selects a range/)).toBeInTheDocument();
      fireEvent.click(box("a"));
      fireEvent.click(box("c"), { shiftKey: true });
      expect(screen.queryByText(/Shift-click selects a range/)).toBeNull();
    });
  });

  describe("a group's own tick", () => {
    const groupBox = (title: string) => screen.getByRole("checkbox", { name: `Select everything in ${title}` }) as HTMLInputElement;
    const items = [item("a"), item("b", { risk: "review", warning: "symbols" }), item("busy", { risk: "blocked", warning: "in use" }), item("wt", { kind: "worktree", removal: "worktree" })];

    it("selects everything in the group that can be deleted, review items too, and nothing in another group", () => {
      render(<StorageTab view={view({ items })} onAsk={null} />);
      fireEvent.click(groupBox("Caches and logs"));
      expect(screen.getByRole("checkbox", { name: "Delete a" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Delete b" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Delete wt" })).not.toBeChecked();
      expect(groupBox("Caches and logs").checked).toBe(true);
      expect(screen.getByText(/2 selected/)).toBeInTheDocument();
      // Pressed again, it selects nothing in the group.
      fireEvent.click(groupBox("Caches and logs"));
      expect(screen.getByText(/Nothing selected/)).toBeInTheDocument();
    });

    it("shows a dash when only some of the group is selected, and then selects the rest", () => {
      render(<StorageTab view={view({ items })} onAsk={null} />);
      fireEvent.click(screen.getByRole("checkbox", { name: "Delete a" }));
      expect(groupBox("Caches and logs").indeterminate).toBe(true);
      expect(groupBox("Caches and logs").checked).toBe(false);
      fireEvent.click(groupBox("Caches and logs"));
      expect(groupBox("Caches and logs").indeterminate).toBe(false);
      expect(screen.getByRole("checkbox", { name: "Delete b" })).toBeChecked();
    });

    it("says how much of the group is selected, and can't be pressed when nothing in it can be deleted", () => {
      render(<StorageTab view={view({ items: [...items, item("x", { kind: "download", risk: "blocked", warning: "open" })] })} onAsk={null} />);
      const head = () => screen.getByRole("region", { name: "Caches and logs" }).querySelector(".storage-group-size")!;
      expect(head()).toHaveTextContent(/^4\.0 GB$/);
      fireEvent.click(screen.getByRole("checkbox", { name: "Delete a" }));
      expect(head()).toHaveTextContent("2.0 GB of 4.0 GB");
      expect(groupBox("Downloads")).toBeDisabled();
    });

    it("folds its group shut and opens it again", () => {
      render(<StorageTab view={view({ items })} onAsk={null} />);
      const toggle = within(screen.getByRole("region", { name: "Caches and logs" })).getByRole("button", { name: /Caches and logs/ });
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("checkbox", { name: "Delete a" })).toBeNull();
      fireEvent.click(toggle);
      expect(screen.getByRole("checkbox", { name: "Delete a" })).toBeInTheDocument();
    });
  });

  describe("the bar of kinds", () => {
    it("has a piece per kind, biggest first, filled as far as that kind is selected", () => {
      render(<StorageTab view={view({ items: [...spread, item("c2", { name: "more cache", bytes: 1 * GB, ticked: true })] })} onAsk={null} />);
      const segs = [...document.querySelectorAll<HTMLElement>(".storage-seg")];
      expect(segs.map((s) => s.dataset.kind)).toEqual(["worktree", "build_output", "cache", "trash"]);
      const fill = (kind: string) => (document.querySelector(`.storage-seg[data-kind="${kind}"] .storage-seg-fill`) as HTMLElement).style.width;
      expect([fill("worktree"), fill("build_output"), fill("cache"), fill("trash")]).toEqual(["0%", "100%", "25%", "100%"]);
    });

    it("names the kind the pointer is on in place of the total, and goes to its list when pressed", () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      render(<StorageTab view={view({ items: spread })} onAsk={null} />);
      const seg = document.querySelector('.storage-seg[data-kind="build_output"]')!;
      fireEvent.pointerEnter(seg);
      expect(screen.getByRole("region", { name: "Disk" })).toHaveTextContent("Build output · 6.0 GB of 6.0 GB selected");
      fireEvent.click(seg);
      expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByRole("region", { name: "Build output" }));
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
  });

  it("totals what was found from what is not inside another item, and says what is selected and what goes to the Trash first", () => {
    const items = [
      item("wt", { kind: "worktree", removal: "worktree", bytes: 10 * GB }),
      item("inner", { kind: "build_output", bytes: 4 * GB, within: "wt" }),
      item("r", { kind: "repo", removal: "trash", bytes: 3 * GB, ticked: true }),
      item("c", { kind: "cache", bytes: 2 * GB, ticked: true }),
    ];
    render(<StorageTab view={view({ items })} onAsk={null} />);
    expect(screen.getByText("15.0 GB found to clear")).toBeInTheDocument();
    expect(screen.getByText(/2 selected · frees 2\.0 GB, 3\.0 GB goes to the Trash first/)).toBeInTheDocument();
  });

  it("counts what Claude suggested for the title bar's dot", () => {
    expect(suggestedCount(null)).toBe(0);
    expect(suggestedCount(view({ items: [item("a"), item("b", { suggestion: "idle" }), item("c", { suggestion: "old" })] }))).toBe(2);
  });
});
