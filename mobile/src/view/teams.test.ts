import type { RemoteChat } from "../protocol/generated/RemoteChat";
import { groups, matches, rows, sections, teamSummary, withoutRole } from "./home";

const NOW = 10_000_000;
const chat = (over: Partial<RemoteChat> = {}): RemoteChat => ({ slot: "a", title: "Release 0.1.53", project: "lantern", status: "idle", last_seq: 1, active_at: NOW - 60_000, permissions: null, preset: null, project_color: null, workflow: null, ...over });
const lead = (over: Partial<RemoteChat> = {}) => chat({ slot: "lead", title: "Number gate", workflow: "team", active_at: NOW - 3_600_000, ...over });
const agent = (slot: string, over: Partial<RemoteChat> = {}) => chat({ slot, title: `reviewer-${slot}`, lead: "lead", role: "Reviewer", active_at: NOW - 3_600_000, ...over });

describe("a team on the phone", () => {
  it("is one row, its Lead's, with its agents folded under it in the list's order", () => {
    const list = rows([lead(), agent("w1", { active_at: NOW - 7_200_000 }), agent("w2", { status: "working" }), chat({ slot: "c" })], NOW);
    expect(list.map((r) => r.slot)).toEqual(["lead", "c"]);
    expect(list[0].team?.agents.map((a) => a.slot)).toEqual(["w2", "w1"]);
    expect(list[0].team?.agents[0]).toMatchObject({ title: "w2", role: "Reviewer", initial: "R" });
  });

  it("stands where its most pressing agent would: one that needs you takes the team up to what needs you", () => {
    const list = rows([chat({ slot: "c", status: "working" }), lead(), agent("w1", { status: "needs_you" })], NOW);
    expect(sections(list).map((s) => [s.key, s.rows.map((r) => r.slot)])).toEqual([
      ["needs_you", ["lead"]],
      ["working", ["c"]],
    ]);
    expect(list.find((r) => r.slot === "lead")?.note).toBe("Needs you");
  });

  it("says what its agents add up to", () => {
    const [team] = rows([lead(), agent("w1", { status: "working" }), agent("w2", { status: "working" }), agent("w3", { status: "needs_you" }), agent("w4")], NOW);
    expect(teamSummary(team.team!)).toBe("4 agents · 2 working · 1 needs you");
    const [one] = rows([lead(), agent("w1")], NOW);
    expect(teamSummary(one.team!)).toBe("1 agent");
  });

  it("is found by a search for one of its agents", () => {
    const [team] = rows([lead(), agent("w1", { preview: "RESULT: issues 3" })], NOW);
    expect(matches(team, "issues")).toBe(true);
    expect(matches(team, "reviewer")).toBe(true);
    expect(matches(team, "zebra")).toBe(false);
  });

  it("counts an agent that needs you in its project's card", () => {
    const [g] = groups(rows([lead(), agent("w1", { status: "needs_you" }), agent("w2", { status: "needs_you" })], NOW));
    expect(g.rows.map((r) => r.slot)).toEqual(["lead"]);
    expect(g.needsYou).toBe(2);
  });

  it("names an untitled Lead a team, and an untitled agent by its role", () => {
    const [team] = rows([lead({ title: null }), agent("w1", { title: null })], NOW);
    expect(team.title).toBe("New team");
    expect(team.team?.agents[0].title).toBe("Reviewer");
  });

  it("lists an agent whose Lead isn't listed as a row of its own", () => {
    expect(rows([agent("w1")], NOW).map((r) => r.slot)).toEqual(["w1"]);
  });

  it("is as before from a Mac that says nothing of teams", () => {
    expect(rows([chat({ slot: "a" }), chat({ slot: "b", title: null })], NOW).map((r) => [r.slot, r.title, r.team])).toEqual([
      ["a", "Release 0.1.53", undefined],
      ["b", "New chat", undefined],
    ]);
  });

  it("names an agent without its role at the front, which its row says under it", () => {
    expect(withoutRole("qa-tester-builder-number-gate", "QA tester")).toBe("builder-number-gate");
    expect(withoutRole("Reviewer-limits-ui", "Reviewer")).toBe("limits-ui");
    expect(withoutRole("reviewer", "Reviewer")).toBe("reviewer");
    expect(withoutRole("reviewers-gate", "Reviewer")).toBe("reviewers-gate");
    expect(withoutRole("builder-gate", undefined)).toBe("builder-gate");
  });
});
