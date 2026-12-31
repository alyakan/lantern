import { describe, expect, it } from "vitest";
import type { Chats } from "../sessions";
import type { ChatItem } from "../store";
import { attentionFor } from "./attention";
import { bannerName, calmLine, chatBanner, checksBanner, dueBanner, finishedBanner, onlyTakingNote, quiet, type Banner } from "./banner";

const user: ChatItem = { type: "user", id: "u1", text: "fix it" };
const says = (text: string): ChatItem => ({ type: "assistant", id: "m1", text });
const turn = (extra: Partial<Extract<ChatItem, { type: "turn" }>> = {}): ChatItem => ({ type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 5, denied: 0, ...extra });
const ask = (toolName: string, input: unknown): ChatItem => ({ type: "permission", id: "p1", toolName, input, decision: null });
const banner = (...items: ChatItem[]) => chatBanner(attentionFor(items, "/dev/acme", () => "RAW")!, items, { slot: "s1", name: "Login form", folder: "/dev/acme" });
const words = (...items: ChatItem[]) => {
  const b = banner(...items);
  return b && [b.title, b.body];
};

describe("quiet", () => {
  it.each([
    ["Merged as 4a21dedb, tests pass", "Merged, tests pass"],
    ["Fixed in `d7d5d071` and b8d6cdd3f00d", "Fixed and"],
    ["Published v0.1.205 to TestFlight", "Published to TestFlight"],
    ["Updated React from 18.2.0 to 19.0.0", "Updated React"],
    ["Merged lantern/notifications-look-w6", "Merged lantern/notifications-look"],
    ["Thread w3 is done (w4)", "Thread is done"],
    ["s46's highlights guard is committed", "highlights guard is committed"],
    ["See [the plan](https://x.test/a) or https://x.test/b", "See the plan or"],
    ["Uses **bold**, `code` and snake_case", "Uses bold, code and snake_case"],
  ])("%s", (text, said) => expect(quiet(text)).toBe(said));

  it("leaves words, numbers and addresses that only look like ids", () => {
    for (const text of ["The facade was defaced", "Handled 1234567 rows", "Listens on 127.0.0.1", "Takes 1.5 seconds", "Works in 2026", "Uploads to S3"]) expect(quiet(text)).toBe(text);
  });
});

describe("calmLine", () => {
  it("is the first sentence that has words in it", () => {
    expect(calmLine("\n## Tests pass. All 42 of them ran.\n\nMore")).toBe("Tests pass");
    expect(calmLine("```\nlet x\n```\n| a | b |\n---\n- The retry works")).toBe("The retry works");
    expect(calmLine("`4a21dedb`\n\nMerged")).toBe("Merged");
    expect(calmLine("4a21dedb")).toBe("");
    expect(calmLine("w5's tests pass")).toBe("Tests pass");
  });

  it("is cut to fit", () => {
    const line = calmLine("x".repeat(300));
    expect(line).toHaveLength(110);
    expect(line.endsWith("…")).toBe(true);
  });
});

describe("chatBanner", () => {
  it("names the chat and what happened, with one id per chat and one group per project", () => {
    expect(banner(user, says("Tests pass."), turn())).toEqual({ id: "chat:s1", group: "/dev/acme", title: "Login form finished", body: "Tests pass" });
  });

  it("has no body when the turn said nothing", () => {
    expect(words(user, turn())).toEqual(["Login form finished", ""]);
  });

  it("quotes the answer, not what a post-hook made the agent say", () => {
    expect(words(user, says("Fixed the retry."), { type: "hook", id: "h1", text: "x" }, says("Nothing to save."), turn())).toEqual(["Login form finished", "Fixed the retry"]);
  });

  it("says when a turn failed, and nothing when the user stopped it", () => {
    expect(words(user, turn({ isError: true, result: "Credit balance too low" }))).toEqual(["Login form ran into a problem", "Credit balance too low"]);
    expect(banner(user, turn({ stopped: true }))).toBeNull();
  });

  it("says what is wanted, never the command or a tool's raw name", () => {
    expect(words(user, ask("Bash", { command: "rm -rf build" }))).toEqual(["Login form needs you", "Wants to run a command"]);
    expect(words(user, ask("Edit", { file_path: "/dev/acme/src/login.ts" }))).toEqual(["Login form needs you", "Wants to edit login.ts"]);
    expect(words(user, ask("mcp__linear__save_issue", { a: 1 }))).toEqual(["Login form needs you", "Wants to use a tool"]);
  });

  it("asks the question, and shows a plan's and an approval's first line", () => {
    const question = (text: string) => ({ question: text, header: "h", options: [], multiSelect: false });
    expect(words(user, ask("AskUserQuestion", { questions: [question("Which database?")] }))).toEqual(["Login form has a question", "Which database?"]);
    expect(words(user, ask("AskUserQuestion", { questions: [question("Which database?"), question("Add tests?")] }))).toEqual(["Login form has 2 questions", "Which database?"]);
    expect(words(user, ask("AskUserQuestion", {}))).toEqual(["Login form has a question", ""]);
    expect(words(user, ask("ExitPlanMode", { plan: "# Retry failed fetches\n\n1. …" }))).toEqual(["Login form has a plan", "Retry failed fetches"]);
    expect(words(user, ask("Approval", { action: "Push the branch" }))).toEqual(["Login form needs your approval", "Push the branch"]);
    expect(words(user, ask("Variations", {}))).toEqual(["Login form needs you", "Pick a version"]);
  });
});

describe("bannerName", () => {
  it("is the chat's title without ids, or its project when it has none", () => {
    expect(bannerName("Notifications look w6", "/dev/acme")).toBe("Notifications look");
    expect(bannerName("New chat", "/dev/acme")).toBe("acme");
    expect(bannerName("New chat", null)).toBe("Your chat");
  });
});

describe("finishedBanner", () => {
  const one = (name: string, group = "/p"): { name: string; banner: Banner } => ({ name, banner: { id: `chat:${name}`, group, title: `${name} finished`, body: "" } });
  it("is the chat's own for one, and one banner for several", () => {
    expect(finishedBanner([])).toBeNull();
    expect(finishedBanner([one("A")])?.title).toBe("A finished");
    expect(finishedBanner([one("A"), one("B")])).toEqual({ id: "finished", group: "/p", title: "2 chats finished", body: "A and B" });
    expect(finishedBanner([one("A"), one("B"), one("C"), one("D", "/q")])).toEqual({ id: "finished", group: "chats", title: "4 chats finished", body: "A, B and 2 more" });
  });
});

describe("onlyTakingNote", () => {
  const chats = (prompt: Partial<ChatItem>, thread: string, extra = {}): Chats =>
    ({ active: "lead", slots: { lead: { items: [{ ...user, ...prompt }, turn()], status: "idle", queued: [], ...extra }, t: { items: [user], status: thread, queued: [] } }, agents: { t: { parent: "lead", name: "T" } } }) as unknown as Chats;
  it("is a turn Lantern started while a thread is still at work", () => {
    expect(onlyTakingNote(chats({ auto: true }, "running"), "lead")).toBe(true);
    expect(onlyTakingNote(chats({ auto: true }, "idle"), "lead")).toBe(false);
    expect(onlyTakingNote(chats({}, "running"), "lead")).toBe(false);
    expect(onlyTakingNote(chats({ auto: true, click: true }, "running"), "lead")).toBe(false);
    expect(onlyTakingNote(chats({ auto: true }, "running", { autoPaused: true }), "lead")).toBe(false);
  });
});

describe("the other banners", () => {
  it("names the checks that failed, or counts them", () => {
    expect(checksBanner("/p/acme", 7, "Login form", ["Tests", "Lint"])).toEqual({ id: "checks:/p/acme:7", group: "/p/acme", title: "Checks failed for Login form", body: "Tests and Lint didn't pass" });
    expect(checksBanner("/p/acme", 7, "acme", ["a", "b", "c"]).body).toBe("3 checks didn't pass");
  });

  it("keeps a to-do's own words", () => {
    expect(dueBanner("/p/acme", [{ id: "1", title: "Ship v1.2.3" }])).toEqual({ id: "todo:1", group: "/p/acme", title: "Ship v1.2.3", body: "Due in acme" });
    expect(dueBanner("/p/acme", [{ id: "1", title: "a" }, { id: "2", title: "b" }])).toMatchObject({ title: "2 to-dos are due", body: "acme" });
  });
});
