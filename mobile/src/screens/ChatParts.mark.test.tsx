import { StyleSheet } from "react-native";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import type { Item } from "../sync/reducer";
import { lightColors } from "../ui/theme";
import { timeline, type Row } from "../view/timeline";
import { AssistantRow, PageRow, StepsRow, SUMMARY_HEIGHTS_KEPT, SummaryRow, UserRow, withCaret } from "./ChatParts";
import { fileNamed } from "../ui/Markdown";

const said = (id: string, text: string): Item => ({ kind: "assistant", id, text, streaming: false });
const washed = (text: string) => screen.queryAllByText(text).filter((n) => StyleSheet.flatten(n.props.style)?.backgroundColor === lightColors.hiSoft);

describe("what a chat search looks for, in a page and a summary", () => {
  const filler = "Start with the form and the login page. ".repeat(12);
  const page = timeline([said("a1", `# Plan step 1 — Signup\n\n${filler}\n\nThe last line says zebra.`)]).find((r): r is Extract<Row, { kind: "page" }> => r.kind === "page")!;

  it("marks the title of a page and its words", async () => {
    await render(<PageRow row={page} answered={false} onAction={() => {}} mark="signup" />);
    expect(washed("Signup")).toHaveLength(1);
  });

  it("is cut short as it always was, and shown whole while a search marks it, so a match in the part cut can be seen", async () => {
    expect(page.page.body.length).toBeGreaterThan(260);
    await render(<PageRow row={page} answered={false} onAction={() => {}} />);
    expect(screen.queryByText(/zebra/)).toBeNull();
    expect(screen.getByText("Show the whole page")).toBeTruthy();
    await screen.unmount();
    await render(<PageRow row={page} answered={false} onAction={() => {}} mark="zebra" />);
    expect(washed("zebra")).toHaveLength(1);
    expect(screen.getByText("Show less")).toBeTruthy();
  });

  it("a page opened whole is cut short again when the list draws its cell for another page", async () => {
    const other = timeline([said("a2", `# Plan step 2 — Billing\n\n${filler}\n\nThe last line says yak.`)]).find((r): r is Extract<Row, { kind: "page" }> => r.kind === "page")!;
    await render(<PageRow row={page} answered={false} onAction={() => {}} />);
    await fireEvent.press(screen.getByText("Show the whole page"));
    expect(screen.getByText(/zebra/)).toBeTruthy();
    await screen.rerender(<PageRow row={other} answered={false} onAction={() => {}} />);
    expect(screen.queryByText(/yak/)).toBeNull();
    expect(screen.getByText("Show the whole page")).toBeTruthy();
  });

  it("marks a summary's words", async () => {
    const item = { kind: "assistant", id: "a1", text: "Fixed the login bug in auth.ts.", streaming: false } as const;
    const summary: Extract<Row, { kind: "summary" }> = { key: "a-a1", kind: "summary", item, chips: [], durationMs: null, files: [], result: { tests: null, files: [] } };
    await render(<SummaryRow row={summary} onFiles={() => {}} mark="login" />);
    expect(washed("login")).toHaveLength(1);
  });
});

describe("a summary card's height, as the list draws it", () => {
  const summaryOf = (id: string, text: string): Extract<Row, { kind: "summary" }> => ({ key: `a-${id}`, kind: "summary", item: { kind: "assistant", id, text, streaming: false }, chips: [], durationMs: null, files: [], result: { tests: null, files: [] } });
  // The box its words are clipped by (the one that holds what onLayout measures).
  const clip = () => StyleSheet.flatten(screen.getByTestId("summary-words").parent!.props.style)?.maxHeight;
  const measure = async (h: number) => fireEvent(screen.getByTestId("summary-words"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: h } } });

  it("is held at the clipped height until its words are measured, not laid out whole and then cut (scrolling up jumped)", async () => {
    await render(<SummaryRow row={summaryOf("h1", "Fresh words, never measured.")} onFiles={() => {}} />);
    expect(clip()).toBe(230);
    expect(screen.queryByText("Show all")).toBeNull();
    await measure(120);
    expect(clip()).toBeUndefined();
  });

  it("a long one not measured yet has its Show all from the first drawing", async () => {
    await render(<SummaryRow row={summaryOf("h4", "Words that go on and on. ".repeat(40))} onFiles={() => {}} />);
    expect(clip()).toBe(230);
    expect(screen.getByText("Show all")).toBeTruthy();
  });

  it("a cell drawn again for a summary already measured starts at that summary's size", async () => {
    const long = summaryOf("h2", "A long one. ".repeat(40));
    const other = summaryOf("h3", "Another, short.");
    await render(<SummaryRow row={long} onFiles={() => {}} />);
    await measure(900);
    expect(screen.getByText("Show all")).toBeTruthy();
    await screen.rerender(<SummaryRow row={other} onFiles={() => {}} />);
    await measure(60);
    await screen.rerender(<SummaryRow row={long} onFiles={() => {}} />);
    // Before any layout of this drawing: already clipped, with its Show all.
    expect(clip()).toBe(230);
    expect(screen.getByText("Show all")).toBeTruthy();
  });

  it("keeps only the latest sizes it measured: the oldest is forgotten and starts held again", async () => {
    const first = summaryOf("e0", "The first, short.");
    await render(<SummaryRow row={first} onFiles={() => {}} />);
    await measure(60);
    await screen.rerender(<SummaryRow row={summaryOf("e-gap", "Between.")} onFiles={() => {}} />);
    await screen.rerender(<SummaryRow row={first} onFiles={() => {}} />);
    // Remembered as short: shown whole from the first drawing.
    expect(clip()).toBeUndefined();
    for (let i = 1; i <= SUMMARY_HEIGHTS_KEPT; i++) {
      await screen.rerender(<SummaryRow row={summaryOf(`e${i}`, `Summary number ${i}.`)} onFiles={() => {}} />);
      await measure(60);
    }
    await screen.rerender(<SummaryRow row={first} onFiles={() => {}} />);
    expect(clip()).toBe(230);
  });
});

describe("what the agent said between its steps, on their row", () => {
  const notes = ["Now the tests.", "The cache is stale."];

  it("is one chip that opens to each message", async () => {
    await render(<StepsRow chips={[]} notes={notes} onFiles={() => {}} />);
    expect(screen.queryByText("Now the tests.")).toBeNull();
    await fireEvent.press(screen.getByText("2 messages"));
    expect(screen.getByText("Now the tests.")).toBeTruthy();
    expect(screen.getByText("The cache is stale.")).toBeTruthy();
  });

  it("is shown open, with what a chat search looks for marked", async () => {
    await render(<StepsRow chips={[]} notes={notes} onFiles={() => {}} mark="stale" />);
    expect(washed("stale")).toHaveLength(1);
  });

  it("starts closed again when the list draws its cell for another row (it was open for the one before)", async () => {
    await render(<StepsRow rowKey="s-1" chips={[]} notes={notes} onFiles={() => {}} />);
    await fireEvent.press(screen.getByText("2 messages"));
    expect(screen.getByText("Now the tests.")).toBeTruthy();
    await screen.rerender(<StepsRow rowKey="s-2" chips={[]} notes={notes} onFiles={() => {}} />);
    expect(screen.queryByText("Now the tests.")).toBeNull();
  });

  it("has no chip when nothing was said", async () => {
    await render(<StepsRow chips={[]} notes={[]} onFiles={() => {}} />);
    expect(screen.queryByText(/message/)).toBeNull();
  });
});

describe("words still coming in", () => {
  it("end with a caret, except inside a code block that is still open", () => {
    expect(withCaret("Bumping the version")).toBe("Bumping the version ▍");
    expect(withCaret("Here:\n```ts\nconst a")).toBe("Here:\n```ts\nconst a");
    expect(withCaret("Here:\n```ts\nconst a\n```\nDone")).toMatch(/Done ▍$/);
  });
});

describe("a path in Claude's words", () => {
  const files = ["/Users/me/lantern/mobile/src/view/home.ts", "/Users/me/lantern/README.md"];
  it("names an edited file by its whole path, its end, or with a line number", () => {
    expect(fileNamed("home.ts", files)).toBe(files[0]);
    expect(fileNamed("src/view/home.ts", files)).toBe(files[0]);
    expect(fileNamed("mobile/src/view/home.ts:42", files)).toBe(files[0]);
    expect(fileNamed(files[1], files)).toBe(files[1]);
  });
  it("is not a file that wasn't edited, a part of a name, or a few words", () => {
    expect(fileNamed("other.ts", files)).toBeNull();
    expect(fileNamed("ome.ts", files)).toBeNull();
    expect(fileNamed("npm test", files)).toBeNull();
  });
});

describe("your own message's bubble", () => {
  const mine = (text: string): Extract<Item, { kind: "user" }> => ({ kind: "user", id: "u1", text, at: null, sentBy: null });
  const bubble = () => StyleSheet.flatten(screen.getByTestId("your-bubble").props.style);

  it("hugs a message of plain words", async () => {
    await render(<UserRow item={mine("Can you help me debug something?")} />);
    expect(bubble().width).toBeUndefined();
    expect(bubble().maxWidth).toBe("85%");
  });

  it("is as wide as a message gets when it holds code or a table, so it isn't laid out around what scrolls sideways (it came out far too tall, over Claude's reply)", async () => {
    for (const text of ["Here:\n\n```sh\ncurl -sS https://api.example.com/v1/items\n```\n\nThat fails.", "| a | b |\n| - | - |\n| 1 | 2 |"]) {
      await render(<UserRow item={mine(text)} />);
      expect(bubble().width).toBe("85%");
      await screen.unmount();
    }
  });
});

describe("the chat as the Claude app sets it", () => {
  it("sets Claude's words in the sans at 17 with room between the lines, and yours at 17", async () => {
    await render(<AssistantRow item={{ kind: "assistant", id: "a1", text: "Here is the answer.", streaming: false }} />);
    const reply = StyleSheet.flatten(screen.getByText("Here is the answer.").props.style);
    expect(reply).toMatchObject({ fontSize: 17, lineHeight: 25 });
    expect(reply.fontFamily).toBeUndefined();
    await screen.unmount();
    await render(<UserRow item={{ kind: "user", id: "u1", text: "Fix it", at: null, sentBy: null }} />);
    expect(StyleSheet.flatten(screen.getByText("Fix it").props.style)).toMatchObject({ fontSize: 17, lineHeight: 24 });
  });

  it("puts the photos you sent above your words, not inside the bubble", async () => {
    await render(<UserRow item={{ kind: "user", id: "u2", text: "Look", at: null, sentBy: null, images: 1, thumbs: ["file:///a.jpg"] }} />);
    const photo = screen.getByLabelText("Photo 1 you sent");
    expect(StyleSheet.flatten(photo.props.style)).toMatchObject({ width: 96, height: 128 });
    expect(within(screen.getByTestId("your-bubble")).queryByLabelText("Photo 1 you sent")).toBeNull();
  });

  it("puts Copy and More under the last reply only", async () => {
    const reply = { kind: "assistant" as const, id: "a2", text: "Done.", streaming: false };
    await render(<AssistantRow item={reply} last onActions={() => {}} />);
    expect(screen.getByRole("button", { name: "Copy reply" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "More" })).toBeTruthy();
    await screen.unmount();
    await render(<AssistantRow item={reply} onActions={() => {}} />);
    expect(screen.queryByRole("button", { name: "Copy reply" })).toBeNull();
  });
});

describe("photos in your message", () => {
  it("shows the ones this phone kept when the message only says how many, and a tap opens one whole", async () => {
    await render(<UserRow item={{ kind: "user", id: "u7", text: "Look", at: null, sentBy: null, images: 1 }} saved={["file:///kept.jpg"]} />);
    expect(screen.getByLabelText("Photo 1 you sent")).toBeTruthy();
    expect(screen.queryByText("1 photo sent")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Open photo 1" }));
    expect(screen.getByLabelText("Photo 1 of 1")).toBeTruthy();
  });

  it("says how many when nothing was kept", async () => {
    await render(<UserRow item={{ kind: "user", id: "u6", text: "Look", at: null, sentBy: null, images: 2 }} />);
    expect(screen.getByText(/2 photos sent/)).toBeTruthy();
  });
});
