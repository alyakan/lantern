import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ProjectPulls, PullInfo } from "../types";
import { PullsTab } from "./PullsTab";

const NOW = Date.parse("2026-12-08T12:00:00Z");

function pr(number: number, over: Partial<PullInfo> = {}): PullInfo {
  return { number, title: `API-1: Pull ${number}`, url: `https://github.com/o/r/pull/${number}`, author: "ada", branch: `feat/${number}`, base: "main", fork: false, draft: false, updated_at: "2026-12-08T06:00:00Z", checks: "pass", review: null, mergeable: "MERGEABLE", merge_state: "BLOCKED", comments: 3, review_asked: false, threads_open: 0, threads_waiting: 0, behind: 0, ...over };
}

const data = (pulls: PullInfo[], over: Partial<ProjectPulls> = {}): ProjectPulls => ({ github: "o/r", gh: "ready", error: null, viewer: "ada", default_branch: "main", pulls, checkouts: [], ...over });
const view = (d: ProjectPulls | null, over: { loading?: boolean; at?: number | null; error?: string | null } = {}) => ({ data: d, folder: "/r", loading: false, at: null, error: null, refresh: vi.fn(), ...over });

describe("PullsTab", () => {
  it("shows a stack as one row that opens to its pull requests, top first, with what waits on you", () => {
    const pulls = [pr(1, { threads_waiting: 2 }), pr(2, { base: "feat/1", behind: 1 }), pr(3, { base: "feat/2" }), pr(9, { title: "Lonely", checks: "fail" })];
    render(<PullsTab view={view(data(pulls))} now={NOW} onAct={() => "Sent."} />);
    const yours = screen.getByRole("region", { name: "Yours" });
    expect(within(yours).getAllByRole("listitem")).toHaveLength(2);
    expect(within(yours).getByText("Stack of 3")).toBeTruthy();
    expect(within(yours).getByText("Lonely")).toBeTruthy();
    const toggle = screen.getByRole("button", { name: /API-1.*Stack of 3/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    const ladder = screen.getByRole("list", { name: /top of the stack first/ });
    const rungs = within(ladder).getAllByRole("listitem");
    expect(rungs.map((r) => r.textContent)).toEqual([expect.stringContaining("#3"), expect.stringContaining("#2"), expect.stringContaining("#1"), "main"]);
    expect(within(rungs[1]).getByText("Needs rebase")).toBeTruthy();
    expect(within(rungs[2]).getByText("2 threads waiting on you")).toBeTruthy();
    expect(screen.getByText(/Not ready to merge as a stack/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rebase stack" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Address 2 threads" })).toBeTruthy();
  });

  it("opens and closes a stack from anywhere on its row, but not from its buttons or from inside it", () => {
    const pulls = [pr(1, { threads_waiting: 2 }), pr(2, { base: "feat/1" })];
    const onAct = vi.fn(() => "Sent.");
    render(<PullsTab view={view(data(pulls))} now={NOW} onAct={onAct} />);
    const toggle = screen.getByRole("button", { name: /API-1.*Stack of 2/ });
    // The meta line, nowhere near the title.
    fireEvent.click(screen.getByText(/updated/));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByText(/Not ready to merge as a stack/));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Address 2 threads" }));
    expect(onAct).toHaveBeenCalled();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByText(/updated/));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows the chat's own pull request in a card of its own at the top", () => {
    render(<PullsTab view={view(data([pr(9, { title: "Lonely" }), pr(4, { title: "Mine here" })]))} now={NOW} branch="feat/4" />);
    const sections = screen.getAllByRole("region");
    expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual(["This chat", "Yours"]);
    expect(within(sections[0]).getByText("Mine here")).toBeTruthy();
    expect(within(sections[1]).queryByText("Mine here")).toBeNull();
  });

  it("keeps the list up while it is asked again, says so, and says how fresh it is", () => {
    const { rerender } = render(<PullsTab view={view(data([pr(9, { title: "Lonely" })]), { loading: true, at: NOW - 600_000 })} now={NOW} />);
    expect(screen.getByText("Lonely")).toBeTruthy();
    expect(screen.getByText("Refreshing…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh" })).toHaveProperty("disabled", true);
    rerender(<PullsTab view={view(data([pr(9, { title: "Lonely" })]), { at: NOW - 240_000 })} now={NOW} />);
    expect(screen.getByText("Updated 4m ago")).toBeTruthy();
  });

  it("keeps the list when GitHub can't be reached, and says how old it is", () => {
    render(<PullsTab view={view(data([pr(9, { title: "Lonely" })]), { at: NOW - 720_000, error: "network down" })} now={NOW} />);
    expect(screen.getByText("Lonely")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't reach GitHub just now, so this is the list from 12m ago.");
  });

  it("names a stack by its ticket and the ticket's own title, and counts its threads as one", () => {
    const pulls = [pr(1, { threads_waiting: 5 }), pr(2, { base: "feat/1", threads_waiting: 3 })];
    render(<PullsTab view={view(data(pulls))} now={NOW} names={{ "API-1": "Rate limits" }} />);
    const toggle = screen.getByRole("button", { name: /API-1.*Rate limits.*Stack of 2/ });
    expect(toggle).toBeTruthy();
    expect(screen.getByText("8 threads waiting on you")).toBeTruthy();
  });

  it("hands a step to a chat and says where it went", () => {
    const onAct = vi.fn(() => 'Sent to "Fix it".');
    render(<PullsTab view={view(data([pr(9, { checks: "fail" })]))} now={NOW} onAct={onAct} />);
    fireEvent.click(screen.getByRole("button", { name: "Fix checks" }));
    expect(onAct).toHaveBeenCalledWith(expect.objectContaining({ kind: "checks", numbers: [9] }), expect.anything());
    expect(screen.getByRole("status").textContent).toBe('Sent to "Fix it".');
  });

  it("lists the reviews asked of you, and folds what has been quiet for a month", () => {
    render(<PullsTab view={view(data([pr(5, { author: "grace", review_asked: true }), pr(6, { updated_at: "2026-08-01T00:00:00Z", title: "Old one" })]))} now={NOW} />);
    const reviews = screen.getByRole("region", { name: "Review requested" });
    expect(within(reviews).getByText("Your review is asked")).toBeTruthy();
    expect(within(reviews).getByText("by @grace")).toBeTruthy();
    // No chat to hand it to: no buttons.
    expect(within(reviews).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Old one")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /1 quiet for over a month/ }));
    expect(screen.getByText("Old one")).toBeTruthy();
  });

  it("says why there is nothing to list", () => {
    const { rerender } = render(<PullsTab view={view(data([], { gh: "logged_out" }))} now={NOW} />);
    expect(screen.getByText(/isn't logged in/)).toBeTruthy();
    rerender(<PullsTab view={view(data([]))} now={NOW} />);
    expect(screen.getByText(/no open pull requests here/)).toBeTruthy();
    rerender(<PullsTab view={{ ...view(null), loading: true }} now={NOW} />);
    expect(screen.getByText("Asking GitHub…")).toBeTruthy();
  });
});
