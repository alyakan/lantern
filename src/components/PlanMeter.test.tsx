import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { claudeKey, planLevel, planLine, planSentence, setAccountNames, setProviderUsage, setPlanUsage } from "../lib/planUsage";
import type { UsageRow } from "../lib/usage";
import { setWeekUsage } from "../lib/weekUsage";
import { evenPace, SESSION_SECS } from "../lib/usageMarks";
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

  const meter = () => screen.getByRole("button", { name: /^Plan usage/ });
  const use = (over = {}) => ({ rows: () => [], onOpen: vi.fn(), ...over });

  it("is only a ring while there is plenty left, says the number from 80%, and takes the colour from 95%", () => {
    act(() => setPlanUsage({ used: 0.42, resetsAt: null }));
    render(<PlanMeter />);
    expect(meter()).toHaveTextContent("");
    expect(meter()).toHaveClass("ok");
    expect(meter()).toHaveAccessibleName("Plan usage. Claude: this session 42% used");
    expect(meter()).toHaveAttribute("title", "Plan usage. Claude: this session 42% used");
    act(() => setPlanUsage({ used: 0.85, resetsAt: null }));
    expect(meter()).toHaveTextContent(/^85%$/);
    expect(meter()).toHaveClass("warn");
    act(() => setPlanUsage({ used: 0.96, resetsAt: null }));
    expect(meter()).toHaveTextContent(/^96%$/);
    expect(meter()).toHaveClass("stop");
  });

  it("fills to the limit closest to full and tells every one apart in words", () => {
    act(() => {
      setPlanUsage({ used: 0.1, resetsAt: null });
      setWeekUsage({ used: 0.85, resetsAt: null });
    });
    render(<PlanMeter />);
    expect(meter()).toHaveTextContent(/^85%$/);
    expect(meter()).toHaveAccessibleName("Plan usage. Claude: this session 10% used, this week 85% used");
  });

  it("says in the menu which provider has no reading, and keeps it out of the title bar", () => {
    render(<PlanMeter />);
    expect(meter()).not.toHaveAccessibleName(/Codex/);
    fireEvent.click(meter());
    expect(screen.getByRole("region", { name: "Codex usage" })).toHaveTextContent("No current reading");
  });

  it("follows the open chat's provider, with an empty ring when that one has no reading", () => {
    render(<PlanMeter usage={use({ provider: "gemini" })} />);
    expect(meter()).toHaveAccessibleName("Plan usage. Gemini: no current reading");
    expect(meter()).toHaveTextContent("");
    expect(meter().querySelector(".plan-ring-fill")).toBeNull();
    fireEvent.click(meter());
    expect(screen.getByRole("region", { name: "Gemini usage" })).toHaveTextContent("This chat");
    expect(screen.getByRole("region", { name: "Claude usage" })).not.toHaveTextContent("This chat");
  });

  it("keeps provider readings separate and offers an explicit switch", () => {
    act(() => {
      setPlanUsage({ used: 1, resetsAt: null });
      setProviderUsage({ provider: "codex", updated_at: Date.now() / 1000, windows: [{ label: "5 hours", used: 0.2, resets_at: null, minutes: 300 }] });
    });
    const switchToCodex = vi.fn();
    const { rerender } = render(<PlanMeter usage={use({ provider: "codex" })} />);
    expect(meter()).toHaveAccessibleName("Plan usage. Codex: this session 20% used");
    rerender(<PlanMeter usage={use({ switchToCodex })} />);
    expect(meter()).toHaveTextContent(/^100%$/);
    fireEvent.click(meter());
    fireEvent.click(screen.getByRole("button", { name: "Switch this chat to Codex" }));
    expect(switchToCodex).toHaveBeenCalledOnce();
  });

  it("lists Antigravity once it has said, with each group of models' session and week by name", () => {
    act(() => {
      setPlanUsage({ used: 0.1, resetsAt: null });
      setProviderUsage({ provider: "antigravity", updated_at: Date.now() / 1000, windows: [
        { label: "Gemini · Week", used: 0.41, resets_at: null, minutes: 10080 },
        { label: "Gemini · 5 hours", used: 0.06, resets_at: null, minutes: 300 },
        { label: "Claude & GPT · Week", used: 0, resets_at: null, minutes: 10080 },
        { label: "Claude & GPT · 5 hours", used: 0, resets_at: null, minutes: 300 },
      ] });
    });
    render(<PlanMeter />);
    fireEvent.click(meter());
    const section = screen.getByRole("region", { name: "Antigravity usage" });
    expect(within(section).getAllByRole("meter").map((m) => m.getAttribute("aria-label"))).toEqual(["Gemini, this session used", "Gemini, this week used", "Claude & GPT, this session used", "Claude & GPT, this week used"]);
  });

  it("keeps each Claude account's limits apart: the ring follows the open chat's account and the menu lists them all", () => {
    act(() => {
      setAccountNames([{ id: "work", name: "Work (Acme)" }]);
      setPlanUsage({ used: 0.9, resetsAt: null }, claudeKey(null));
      setPlanUsage({ used: 0.1, resetsAt: null }, claudeKey("work"));
      setWeekUsage({ used: 0.3, resetsAt: null }, claudeKey("work"));
    });
    const { rerender } = render(<PlanMeter usage={use({ account: "work" })} />);
    expect(meter()).toHaveAccessibleName("Plan usage. Claude · Work (Acme): this session 10% used, this week 30% used");
    // The same readings, for a chat on the default login: its own account's number leads.
    rerender(<PlanMeter usage={use({ account: "" })} />);
    expect(meter()).toHaveTextContent(/^90%$/);
    expect(meter()).not.toHaveAccessibleName(/Work/);
    fireEvent.click(meter());
    const pop = screen.getByRole("dialog");
    expect(within(pop).getByRole("region", { name: "Claude · Default login usage" })).toHaveTextContent("90%");
    const work = within(pop).getByRole("region", { name: "Claude · Work (Acme) usage" });
    expect(within(work).getByRole("region", { name: "This session" })).toHaveTextContent("10%");
    expect(within(work).getByRole("region", { name: "This week" })).toHaveTextContent("30%");
    // Once the account is removed it is listed no more.
    act(() => setAccountNames([]));
    expect(within(pop).queryByRole("region", { name: /Work/ })).toBeNull();
    expect(within(pop).getByRole("region", { name: "Claude usage" })).toBeInTheDocument();
  });

  it("does not reuse expired percentages", () => {
    act(() => setProviderUsage({ provider: "codex", updated_at: 1, windows: [{ label: "Session", used: 1, resets_at: 1, minutes: 300 }] }));
    render(<PlanMeter usage={use({ provider: "codex" })} />);
    expect(meter()).toHaveAccessibleName("Plan usage. Codex: no current reading");
  });
});

describe("where the usage went", () => {
  const team = row({ slot: "s2", name: "Team · acme-api", state: "working", cost: 1.5, tokens: 300_000, models: [{ name: "Sonnet", share: 0.62 }, { name: "Opus", share: 0.38 }], members: [row({ slot: "s2", name: "Lead", cost: 0.5, tokens: 90_000 }), row({ slot: "w1", name: "Login form", cost: 1, tokens: 210_000 })] });
  const rows = [team, row({ cost: 0.4, tokens: 50_000, models: [{ name: "Haiku", share: 1 }] })];

  it("opens from the meter with the plan's line, every chat and team and what each used, and a line on what the numbers are", () => {
    act(() => setPlanUsage({ used: 0.62, resetsAt: Date.now() / 1000 + 100 * 60 }));
    render(<PlanMeter usage={{ rows: () => rows, onOpen: vi.fn() }} />);
    const meter = screen.getByRole("button", { name: /^Plan usage/ });
    expect(meter.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(meter);
    const pop = screen.getByRole("dialog", { name: /^Plan usage/ });
    expect(within(pop).getByText(/^Resets (today|tomorrow) /)).toBeInTheDocument();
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
    const meter = screen.getByRole("button", { name: /^Plan usage/ });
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
    fireEvent.click(screen.getByRole("button", { name: /^Plan usage/ }));
    expect(screen.getByText("Nothing open has used any of it yet.")).toBeInTheDocument();
  });
});

describe("the session and week bars", () => {
  it("shows each limit on its line with its reset, a mark for the even pace now, and where the week's pace leads", () => {
    const now = Date.now();
    act(() => setPlanUsage({ used: 0.42, resetsAt: now / 1000 + 2 * 3600 }));
    act(() => setWeekUsage({ used: 0.3, resetsAt: now / 1000 + 3.5 * 86_400 }));
    const { container } = render(<PlanMeter usage={{ rows: () => [], onOpen: vi.fn() }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Plan usage/ }));
    const pop = screen.getByRole("dialog", { name: /^Plan usage/ });
    expect(within(pop).getByRole("meter", { name: "This session used" }).getAttribute("aria-valuenow")).toBe("42");
    expect(within(pop).getByRole("meter", { name: "This week used" }).getAttribute("aria-valuenow")).toBe("30");
    const [session, week] = Array.from(container.querySelectorAll(".usage-bar"));
    // Three of five hours gone, three and a half of seven days.
    expect(parseFloat((session.querySelector(".usage-bar-pace") as HTMLElement).style.left)).toBeCloseTo(60, 1);
    expect(parseFloat((week.querySelector(".usage-bar-pace") as HTMLElement).style.left)).toBeCloseTo(50, 1);
    expect(session).toHaveTextContent(/Resets (today|tomorrow) /);
    expect(week).toHaveTextContent(/about 60% used by then at this pace/);
    act(() => setWeekUsage({ used: 0.7, resetsAt: now / 1000 + 3.5 * 86_400 }));
    expect(week).toHaveTextContent(/At this pace it runs out .*\. Resets /);
    act(() => setWeekUsage({ used: 1, resetsAt: now / 1000 + 3.5 * 86_400 }));
    expect(week).toHaveTextContent(/Limit reached\. Resets /);
  });
});

describe("evenPace", () => {
  it("is how much of the window has gone, and nothing without a reset", () => {
    const reset = 1_800_000_000;
    expect(evenPace(reset, SESSION_SECS, (reset - SESSION_SECS + 3600) * 1000)).toBeCloseTo(0.2);
    expect(evenPace(reset, SESSION_SECS, (reset + 10) * 1000)).toBe(1);
    expect(evenPace(null, SESSION_SECS)).toBeNull();
  });
});
