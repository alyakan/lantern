import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { fenced, unfenced } from "../view/addCode";
import { parseMarkdown } from "../view/markdown";
import { AddCodeSheet } from "./AddCode";
import { PastedCards } from "./PastedText";

const file = Array.from({ length: 92 }, (_, i) => `line ${i + 1}`).join("\n");

async function openSheet(start: "paste" | "file" = "file") {
  const onAdd = jest.fn();
  const find = jest.fn(async (q: string) => (q === "conn" ? ["mobile/src/net/connection.ts"] : []));
  const read = jest.fn(async () => file);
  await render(<AddCodeSheet start={start} files={{ find, read }} onAdd={onAdd} onClose={jest.fn()} />);
  return { onAdd, find, read };
}

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe("Add code, from a file", () => {
  it("finds a file by its name, picks a line and then another, and adds the lines between with where they are from", async () => {
    const { onAdd, read } = await openSheet();
    expect(screen.getByRole("tab", { name: "From a file", selected: true })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Find a file"), "conn");
    await wait(300);
    await fireEvent.press(screen.getByRole("button", { name: "mobile/src/net/connection.ts" }));
    await wait(10);
    expect(read).toHaveBeenCalledWith("mobile/src/net/connection.ts");
    expect(screen.getByText("connection.ts")).toBeTruthy();
    expect(screen.getByText("mobile/src/net")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick lines to add" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByRole("button", { name: "Line 84: line 84" }));
    await fireEvent.press(screen.getByRole("button", { name: "Line 87: line 87" }));
    await fireEvent.press(screen.getByRole("button", { name: "Add lines 84–87" }));
    expect(onAdd).toHaveBeenCalledWith("```ts mobile/src/net/connection.ts:84-87\nline 84\nline 85\nline 86\nline 87\n```");
  });

  it("says when no file is called that", async () => {
    await openSheet();
    await fireEvent.changeText(screen.getByLabelText("Find a file"), "nothing");
    await wait(300);
    expect(screen.getByText("No file of this chat's folder is called that.")).toBeTruthy();
  });

  it("offers only Paste to a Mac that doesn't send files", async () => {
    await render(<AddCodeSheet start="file" onAdd={jest.fn()} onClose={jest.fn()} />);
    expect(screen.queryByRole("tab", { name: "From a file" })).toBeNull();
    expect(screen.getByLabelText("Code to add")).toBeTruthy();
  });
});

describe("code from a file, on its way and in the chat", () => {
  it("keeps the file and its lines in the fence, which the chat's code card reads back", () => {
    const block = fenced("const a = 1;", "ts", { path: "src/a.ts", start: 3, end: 3 });
    expect(block).toBe("```ts src/a.ts:3-3\nconst a = 1;\n```");
    expect(unfenced(block)).toEqual({ lang: "ts", code: "const a = 1;", path: "src/a.ts", start: 3, end: 3 });
    expect(parseMarkdown(block)[0]).toMatchObject({ kind: "code", lang: "ts", title: "src/a.ts", start: 3, end: 3 });
    // A file of no known kind still names itself.
    expect(unfenced(fenced("x", "", { path: "Makefile", start: 1, end: 2 }))).toMatchObject({ lang: "", path: "Makefile" });
  });

  it("is a card across the message box: its language, the file and its lines on a pill, and a × to take it off", async () => {
    const onRemove = jest.fn();
    await render(<PastedCards items={[{ id: "c1", text: "```ts mobile/src/net/connection.ts:112-115\nfunction alive() {\n  return 1;\n}\n```" }]} onOpen={jest.fn()} onRemove={onRemove} />);
    expect(screen.getByRole("button", { name: "Code 1, TS, mobile/src/net/connection.ts, lines 112 to 115" })).toBeTruthy();
    expect(screen.getByText("112–115")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Remove code 1" }));
    expect(onRemove).toHaveBeenCalledWith("c1");
  });
});
