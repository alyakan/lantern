import { describe, expect, it } from "vitest";
import { gist, plainWords } from "./gist";

const REPORT = `## Report: login form

**Done.** The login form now validates inline, keeps what you typed and says which field is wrong.

### What changed
- \`src/auth/LoginForm.tsx\` — field errors

\`\`\`sh
npx vitest run src/auth
\`\`\`

Committed as \`c19656fd\` on \`lantern/login-form\`.`;

describe("a thread's report as one plain line", () => {
  it("takes the first sentences of prose, not the heading, with the marks gone", () => {
    expect(gist(REPORT)).toBe("Done. The login form now validates inline, keeps what you typed and says which field is wrong.");
  });

  it.each([
    ["Committed as c19656fd on lantern/login-form. The tests pass.", "The tests pass."],
    ["I pushed `fix/lum-9-retry` for you. Six tests pass.", "Six tests pass."],
    ["Run `npm test -- signup` to check it. Signup rejects bad emails.", "Signup rejects bad emails."],
    ["Run cargo test to see. The build is green.", "The build is green."],
    ["I edited /Users/me/app/src/store.ts today. It works now.", "It works now."],
    ["The fix is in LoginForm.tsx. The button stays put now.", "The button stays put now."],
    ["Thread w12 did the rest. Nothing else is left.", "Nothing else is left."],
    ["Session 0888314e-4ae2-4016-96e3-95742b42b331 ended. All done.", "All done."],
    ["See https://example.com/x for more. All four pages load.", "All four pages load."],
  ])("never says a command, path, id or hash: %j", (said, want) => expect(gist(said)).toBe(want));

  it("keeps words with a slash, a number or a name in code marks that reads as words", () => {
    expect(gist("The yes/no sheet says `Sign in` and/or `Log in` now.")).toBe("The yes/no sheet says Sign in and/or Log in now.");
    expect(gist("All 1234567 rows moved in 2 passes.")).toBe("All 1234567 rows moved in 2 passes.");
  });

  it("reads links by their words, a list by its first item, and skips tables, quotes' markers and lead-ins", () => {
    expect(gist("### Audit\n\nI found [four endpoints](docs/api.md) with no documentation.")).toBe("I found four endpoints with no documentation.");
    expect(gist("What changed:\n\n- **Retries** back off now\n- Errors say why")).toBe("Retries back off now");
    expect(gist("| Check | Status |\n| --- | --- |\n| Email | done |\n\n> [!NOTE]\n> Signup is stricter.")).toBe("Signup is stricter.");
  });

  it("joins a sentence wrapped over lines, and cuts a very long one", () => {
    expect(gist("The search now ranks exact matches\nfirst, then the rest.")).toBe("The search now ranks exact matches first, then the rest.");
    expect(gist(`${"word ".repeat(80)}end.`, 40)).toMatch(/…$/);
  });

  it("has nothing to say when there is only code, paths, or a heading of a word or two", () => {
    expect(gist("```\nls\n```")).toBe("");
    expect(gist("## Report\n\n- `src/a.ts`\n- `src/b.ts`")).toBe("");
    expect(gist("")).toBe("");
    expect(gist("## All the tests pass")).toBe("All the tests pass");
  });

  it("takes the marks off a question without dropping its words", () => {
    expect(plainWords("Should the screen say **Sign in** or `Log in`?")).toBe("Should the screen say Sign in or Log in?");
    // What is inside code is left as it was typed.
    expect(plainWords("Rename `__init__` or keep **`List<T>`**?")).toBe("Rename __init__ or keep List<T>?");
    // Underscores are part of names, never marks.
    expect(plainWords("Is __dirname__ the same as _here_?")).toBe("Is __dirname__ the same as _here_?");
    expect(gist("Call mcp__github__create_issue once it is done.")).toBe("Call mcp__github__create_issue once it is done.");
    expect(plainWords("Delete `src/old.ts` too?")).toBe("");
    expect(plainWords("Keep the old lock for hand runs?")).toBe("Keep the old lock for hand runs?");
  });

  it("reads only the start of a huge message, so no text can hang the list", () => {
    const hostile = "Done with it. " + "[".repeat(100_000) + " **a".repeat(50_000);
    const began = Date.now();
    expect(gist(hostile)).toContain("Done with it.");
    expect(plainWords(hostile).length).toBeLessThanOrEqual(2000);
    expect(Date.now() - began).toBeLessThan(1000);
  });
});
