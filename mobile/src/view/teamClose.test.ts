import { agreedOf, lostWords, teamCloseQuestion, teamKindOf } from "./teamClose";

const loss = (slot: string, uncommitted = 0, unmerged_commits = 0, worktree = true) => ({ slot, uncommitted, unmerged_commits, worktree });

describe("closing a team's chat from the phone", () => {
  it("knows an agent (it has a Lead) from a Lead (its workflow is Team) from any other chat", () => {
    expect(teamKindOf({ workflow: "chat", lead: "l" })).toBe("agent");
    expect(teamKindOf({ workflow: "team", lead: null })).toBe("lead");
    expect(teamKindOf({ workflow: "chat", lead: null })).toBeNull();
    expect(teamKindOf(undefined)).toBeNull();
  });

  it("says what is lost in words, and nothing when nothing is", () => {
    expect(lostWords(1, 1)).toBe("1 uncommitted file and 1 commit that isn't merged");
    expect(lostWords(0, 4)).toBe("4 commits that aren't merged");
    expect(lostWords(0, 0)).toBeNull();
  });

  it("asks of an agent as the Mac's sidebar does", () => {
    expect(teamCloseQuestion("agent", "gate", { agents: [loss("a")] })).toEqual({ heading: "Close this agent?", body: "“gate” stops, its worktree and branch are removed, and its Lead is told.", lost: null, yes: "Close agent" });
    expect(teamCloseQuestion("agent", "gate", { agents: [loss("a", 0, 0, false)] }).body).toContain("nothing is removed");
    expect(teamCloseQuestion("agent", "gate", { agents: [loss("a", 2)] })).toMatchObject({ lost: "It has 2 uncommitted files. Closing it throws that away for good.", yes: "Discard work and close" });
  });

  it("asks of a Lead for the whole team, adding up what its agents lose", () => {
    const q = teamCloseQuestion("lead", "Number gate", { agents: [loss("a", 1, 0), loss("b", 0, 2)] });
    expect(q).toEqual({ heading: "Close this team?", body: "“Number gate” and its 2 agents close on your Mac. Each agent's worktree and branch are removed.", lost: "Between them they have 1 uncommitted file and 2 commits that aren't merged. Closing the team throws that away for good.", yes: "Discard work and close team" });
    expect(teamCloseQuestion("lead", "Solo", { agents: [] })).toMatchObject({ lost: null, yes: "Close team" });
  });

  it("agrees to lose exactly what was shown, agent by agent", () => {
    expect(agreedOf({ agents: [loss("a", 1, 0), loss("b", 0, 2)] })).toEqual({ a: { uncommitted: 1, unmerged_commits: 0 }, b: { uncommitted: 0, unmerged_commits: 2 } });
  });
});
