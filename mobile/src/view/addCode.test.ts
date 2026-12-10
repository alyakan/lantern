import { fenced, guessLang, langTag, unfenced } from "./addCode";

describe("code added to a message", () => {
  it("guesses the language from the marks languages leave, plain when nothing says", () => {
    expect(guessLang('{ "a": 1 }')).toBe("json");
    expect(guessLang("fn main() {}\n")).toBe("rust");
    expect(guessLang("import SwiftUI\nstruct A: View {}")).toBe("swift");
    expect(guessLang("def go():\n  pass")).toBe("py");
    expect(guessLang("export const a = 1;")).toBe("ts");
    expect(guessLang("git status")).toBe("sh");
    expect(guessLang("hello there")).toBe("");
  });

  it("fences code with a fence longer than any backticks in it, and takes it apart again", () => {
    expect(fenced("\n\nlet a = 1;\n\n", "ts")).toBe("```ts\nlet a = 1;\n```");
    const tricky = fenced("say ```hi```", "");
    expect(tricky).toBe("````\nsay ```hi```\n````");
    expect(unfenced(tricky)).toEqual({ lang: "", code: "say ```hi```" });
    expect(unfenced("```ts\nlet a = 1;\n```")).toEqual({ lang: "ts", code: "let a = 1;" });
    expect(unfenced("just words")).toBeNull();
    expect(langTag("ts")).toBe("TS");
    expect(langTag("")).toBe("Code");
  });
});
