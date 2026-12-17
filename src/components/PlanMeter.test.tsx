import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { claudeKey, planLevel, planLine, planSentence, setAccountNames, setProviderUsage, setPlanUsage } from "../lib/planUsage";
import type { UsageRow } from "../lib/usage";
import { setWeekUsage } from "../lib/weekUsage";
import { DAY_SECS, HOUR_SECS, SESSION_SECS, windowMarks } from "../lib/usageMarks";
import { PlanMeter } from "./PlanMeter";

const row = (over: Partial<UsageRow>): UsageRow => ({ slot: "s1", name: "Fix the login", project: "acme-api", state: "idle", cost: 0, tokens: 0, models: [], start: null, cached: null, ...over });

describe("the plan meter", () => {
  it("says how full the five-hour window is and when it resets, and warns from 80% and stops at 95%", () => {
    const resetsAt = new Date(2026, 9, 15, 14, 30).getTime() / 1000;
    const at = new Date(resetsAt * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(planLine({ used: 0.423, resetsAt })).toBe(`Session 42% · resets ${at}`);
    expect(planLine({ used: 0.1, resetsAt: null })).toBe("Session 10%");
    expect([0.79, 0.8, 0.95].map((used) => planLevel({ used, resetsAt: null }))).toEqual(["ok", "warn", "stop"]);
  });

  it("says in words how long is left of the window", () => {
    const now = new Date(2026, 9, 15, 12, 0).getTime();
    expect(planSentence({ used: 0.62, resetsAt: (now + 100 * 60_000) / 1000 }, now)).toBe("Session: 62% of the 5-hour window, resets in 1h 40m");
    expect(planSentence({ used: 0.62, resetsAt: null }, now)).toBe("Session: 62% of the 5-hour window");
    expect(planSentence({ used: 0.99, resetsAt: (now - 1000) / 1000 }, now)).toBe("Session: 99% of the 5-hour window, resetting now");
  });

  it("names both providers and reports missing usage honestly", () => {
    act(() => setPlanUsage({ used: .85, resetsAt: null }));
    render(<PlanMeter />);
    const button = screen.getByRole("button", { name: /^Usage by provider/ });
    expect(button).toHaveTextContent("Claude 85%");
    expect(button).toHaveTextContent("Codex —");
    fireEvent.click(button);
    expect(screen.getByText("Usage unavailable")).toBeInTheDocument();
  });

  it("keeps provider readings separate and offers an explicit switch", () => {
    act(() => {
      setPlanUsage({ used: 1, resetsAt: null });
      setProviderUsage({ provider: "codex", updated_at: Date.now() / 1000, windows: [{ label: "5 hours", used: .2, resets_at: null, minutes: 300 }] });
    });
    const switchToCodex = vi.fn();
    render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn(), switchToCodex }} />);
    const button = screen.getByRole("button", { name: /^Usage by provider/ });
    expect(button).toHaveTextContent("Claude 100%");
    expect(button).toHaveTextContent("Codex 20%");
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Switch this chat to Codex" }));
    expect(switchToCodex).toHaveBeenCalledOnce();
  });

  it("lists Antigravity once it has said, with each group of models' session and week by name", () => {
    act(() => {
      setPlanUsage({ used: .1, resetsAt: null });
      setProviderUsage({ provider: "antigravity", updated_at: Date.now() / 1000, windows: [
        { label: "Gemini · Week", used: .41, resets_at: null, minutes: 10080 },
        { label: "Gemini · 5 hours", used: .06, resets_at: null, minutes: 300 },
        { label: "Claude & GPT · Week", used: 0, resets_at: null, minutes: 10080 },
        { label: "Claude & GPT · 5 hours", used: 0, resets_at: null, minutes: 300 },
      ] });
    });
    render(<PlanMeter />);
    const button = screen.getByRole("button", { name: /^Usage by provider/ });
    expect(button).toHaveTextContent("Antigravity 41%");
    fireEvent.click(button);
    const section = screen.getByRole("region", { name: "Antigravity usage" });
    expect(within(section).getAllByRole("meter").map((m) => m.getAttribute("aria-label"))).toEqual(["Gemini · 5 hours used", "Gemini · Week used", "Claude & GPT · 5 hours used", "Claude & GPT · Week used"]);
  });

  it("keeps each Claude account's limits apart: the bar follows the open chat's account and the pop-over lists them all", () => {
    act(() => {
      setAccountNames([{ id: "work", name: "Work" }]);
      setPlanUsage({ used: 0.9, resetsAt: null }, claudeKey(null));
      setPlanUsage({ used: 0.1, resetsAt: null }, claudeKey("work"));
      setWeekUsage({ used: 0.3, resetsAt: null }, claudeKey("work"));
    });
    const { rerender } = render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn(), account: "work" }} />);
    const button = screen.getByRole("button", { name: /^Usage by provider/ });
    expect(button).toHaveTextContent("Claude (Work) 10% · wk 30%");
    expect(button).not.toHaveTextContent("Claude (default)");
    // The same readings, for a chat on the default login: its own account's number leads.
    rerender(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn(), account: "" }} />);
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).toHaveTextContent("Claude (default) 90%");
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).not.toHaveTextContent("Claude (Work)");
    fireEvent.click(screen.getByRole("button", { name: /^Usage by provider/ }));
    const pop = screen.getByRole("dialog");
    expect(within(pop).getByRole("region", { name: "Claude (default) usage" })).toHaveTextContent("90%");
    const work = within(pop).getByRole("region", { name: "Claude (Work) usage" });
    expect(within(work).getByRole("region", { name: "Session" })).toHaveTextContent("10%");
    expect(within(work).getByRole("region", { name: "Week" })).toHaveTextContent("30%");
    act(() => {
      setAccountNames([]);
      setPlanUsage({ used: 0, resetsAt: null }, claudeKey("work"));
    });
  });

  it("stops listing an account's usage once the account is removed", () => {
    act(() => {
      setAccountNames([{ id: "home", name: "Home" }]);
      setPlanUsage({ used: 0.4, resetsAt: null }, claudeKey("home"));
    });
    render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn(), account: "home" }} />);
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).toHaveTextContent("Claude (Home) 40%");
    act(() => setAccountNames([]));
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).not.toHaveTextContent("Home");
  });

  it("calls the login plain Claude when no account has been added", () => {
    act(() => {
      setAccountNames([]);
      setPlanUsage({ used: 0.5, resetsAt: null });
    });
    render(<PlanMeter />);
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).toHaveTextContent("Claude 50%");
  });

  it("does not reuse expired percentages", () => {
    act(() => setProviderUsage({ provider: "codex", updated_at: 1, windows: [{ label: "Session", used: 1, resets_at: 1, minutes: 300 }] }));
    render(<PlanMeter />);
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).toHaveTextContent("Codex —");
  });

  it("names both windows on the bar, the session first, so the week cannot be mistaken for the session", () => {
    act(() => {
      setPlanUsage({ used: 0.1, resetsAt: null });
      setWeekUsage({ used: 0.85, resetsAt: null });
    });
    render(<PlanMeter />);
    const button = screen.getByRole("button", { name: /^Usage by provider/ });
    expect(button).toHaveTextContent("Claude 10% · wk 85%");
    expect(button).not.toHaveTextContent("Claude 85%");
  });

  it("labels the week when only the week is known", () => {
    act(() => {
      setAccountNames([{ id: "solo", name: "Solo" }]);
      setWeekUsage({ used: 0.85, resetsAt: null }, claudeKey("solo"));
    });
    render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn(), account: "solo" }} />);
    expect(screen.getByRole("button", { name: /^Usage by provider/ })).toHaveTextContent("Claude (Solo) wk 85%");
    act(() => setAccountNames([]));
  });

});

describe("where the usage went", () => {
  const team = row({ slot: "s2", name: "Team · acme-api", state: "working", cost: 1.5, tokens: 300_000, models: [{ name: "Sonnet", share: 0.62 }, { name: "Opus", share: 0.38 }], members: [row({ slot: "s2", name: "Lead", cost: 0.5, tokens: 90_000 }), row({ slot: "w1", name: "Login form", cost: 1, tokens: 210_000 })] });
  const rows = [team, row({ cost: 0.4, tokens: 50_000, models: [{ name: "Haiku", share: 1 }] })];

  it("opens from the meter with the plan's line, every chat and team and what each used, and a line on what the numbers are", () => {
    act(() => setPlanUsage({ used: 0.62, resetsAt: Date.now() / 1000 + 100 * 60 }));
    render(<PlanMeter usage={{ rows: () => rows, onOpen: vi.fn() }} />);
    const meter = screen.getByRole("button", { name: /^Usage by provider/ });
    expect(meter.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(meter);
    const pop = screen.getByRole("dialog", { name: /^Usage by provider/ });
    expect(within(pop).getByText(/^62% used · resets/)).toBeInTheDocument();
    const top = within(pop).getAllByRole("listitem")[0];
    expect(top.textContent).toContain("Team · acme-api");
    expect(top.textContent).toContain("Working");
    expect(top.textContent).toContain("$1.50 · 300k tokens");
    expect(top.textContent).toContain("Sonnet 62%, Opus 38%");
    expect(within(pop).getByText(/do not add up to a subscription percentage/)).toBeInTheDocument();
    // A team's agents are listed when it is opened.
    expect(within(pop).queryByText("Login form")).toBeNull();
    fireEvent.click(within(pop).getByRole("button", { name: "Show Team · acme-api's agents" }));
    expect(within(pop).getByText("Login form")).toBeInTheDocument();
    expect(within(pop).getByText("Lead")).toBeInTheDocument();
  });

  it("opens a chat when its name is pressed, and closes on Escape with focus back on the meter", () => {
    act(() => setPlanUsage({ used: 0.3, resetsAt: null }));
    const onOpen = vi.fn();
    render(<PlanMeter usage={{ rows: () => rows, onOpen }} />);
    const meter = screen.getByRole("button", { name: /^Usage by provider/ });
    fireEvent.click(meter);
    fireEvent.click(screen.getByRole("button", { name: "Fix the login" }));
    expect(onOpen).toHaveBeenCalledWith("s1");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(meter);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(meter);
  });

  it("says so when nothing open has used anything", () => {
    act(() => setPlanUsage({ used: 0.1, resetsAt: null }));
    render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn() }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Usage by provider/ }));
    expect(screen.getByText("Nothing open has used any of it yet.")).toBeInTheDocument();
  });
});

describe("the session and week bars", () => {
  it("shows both windows as bars, with a tick for each hour of the session and each day of the week, and the week's pace", () => {
    const now = Date.now();
    act(() => setPlanUsage({ used: 0.42, resetsAt: now / 1000 + 2 * 3600 }));
    act(() => setWeekUsage({ used: 0.3, resetsAt: now / 1000 + 3.5 * 86_400 }));
    const { container } = render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn() }} />);
    const meter = screen.getByRole("button", { name: /^Usage by provider/ });
    fireEvent.click(meter);
    const pop = screen.getByRole("dialog", { name: /^Usage by provider/ });
    expect(within(pop).getByRole("meter", { name: "Session used" }).getAttribute("aria-valuenow")).toBe("42");
    expect(within(pop).getByRole("meter", { name: "Week used" }).getAttribute("aria-valuenow")).toBe("30");
    const [session, week] = Array.from(container.querySelectorAll(".usage-bar"));
    expect(session.querySelectorAll(".usage-bar-tick")).toHaveLength(4);
    expect(week.querySelectorAll(".usage-bar-tick")).toHaveLength(6);
    expect(week.querySelectorAll(".usage-bar-days span")).toHaveLength(7);
    // Three of five hours gone, three and a half of seven days.
    expect(parseFloat((session.querySelector(".usage-bar-pace") as HTMLElement).style.left)).toBeCloseTo(60, 1);
    expect(parseFloat((week.querySelector(".usage-bar-pace") as HTMLElement).style.left)).toBeCloseTo(50, 1);
    expect(within(pop).getByText(/At this pace about 60% will be used by the reset/)).toBeInTheDocument();
  });
});

describe("windowMarks", () => {
  it("puts a mark at the end of each step inside the window and the even pace now, and nothing without a reset", () => {
    const reset = 1_800_000_000;
    const { marks, pace } = windowMarks(reset, SESSION_SECS, HOUR_SECS, (reset - SESSION_SECS + 3600) * 1000);
    expect(marks.map((m) => m.at)).toEqual([0.2, 0.4, 0.6, 0.8]);
    expect(marks[0].when).toBe(reset - SESSION_SECS + 3600);
    expect(pace).toBeCloseTo(0.2);
    expect(windowMarks(reset, SESSION_SECS, HOUR_SECS, (reset + 10) * 1000).pace).toBe(1);
    expect(windowMarks(null, SESSION_SECS, HOUR_SECS)).toEqual({ marks: [], pace: null, middles: [] });
    // A week's days are named at their middles: seven, each a day after the last.
    const days = windowMarks(reset, 7 * DAY_SECS, DAY_SECS).middles;
    expect(days.map((d) => d.at)).toEqual([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5].map((x) => x / 7));
    expect(days[1].when - days[0].when).toBe(DAY_SECS);
  });
});
