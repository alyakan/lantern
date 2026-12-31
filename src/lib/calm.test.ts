import { describe, expect, it } from "vitest";
import { leadOf, withoutCommits } from "./calm";

describe("withoutCommits", () => {
  it.each([
    ["merged as 4a21dedb, all 48 tests pass", "merged, all 48 tests pass"],
    ["Pushed (71203d16).", "Pushed."],
    ["fixed in commits 4a21dedb and b8d6cdd3 today", "fixed today"],
    ["on `f7e1adbd`", "on"],
    ["done, see 4a21dedb..b8d6cdd3", "done, see"],
  ])("%s", (text, calm) => expect(withoutCommits(text)).toBe(calm));

  it("leaves words and numbers alone", () => {
    for (const text of ["The facade was defaced", "1234567 rows in 20261231", "deadbeef is a word here", "takes 2.4 s"]) expect(withoutCommits(text)).toBe(text);
  });
});

describe("leadOf", () => {
  it("is the first sentence, without marks or commits", () => {
    expect(leadOf("## **Login form** is in (4a21dedb). All 48 tests pass.")).toBe("Login form is in.");
    expect(leadOf("\n- Read `api.md` first\n- then more")).toBe("Read api.md first");
    expect(leadOf("Shipped 2.4 today")).toBe("Shipped 2.4 today");
    expect(leadOf("")).toBe("");
  });
});
