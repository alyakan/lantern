import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking, View } from "react-native";
import { Markdown } from "./Markdown";
import { FILE_LINK } from "../view/nativeText";

// The native view, faked: a View that keeps what it was given.
jest.mock("../../modules/lantern-text", () => {
  const { View: V } = jest.requireActual("react-native");
  return { LanternText: (props: object) => <V testID="native-text" {...props} /> };
});

const views = () => screen.getAllByTestId("native-text");

describe("Claude's words in the native text view", () => {
  it("draws each run of prose as one view, and a code block's code in one of its own", async () => {
    await render(<Markdown voice="reply" native text={"One.\n\nTwo.\n\n```ts\nconst x = 1\n```\n\nThree."} />);
    const v = views();
    expect(v).toHaveLength(3);
    expect(v[0].props.paragraphs.map((p: { runs: { text: string }[] }) => p.runs[0].text)).toEqual(["One.", "Two."]);
    expect(v[1].props.paragraphs[0]).toMatchObject({ family: "Menlo", size: 13 });
    expect(v[2].props.paragraphs[0].runs[0].text).toBe("Three.");
  });

  it("is drawn in React while searching, and for your own words", async () => {
    await render(
      <View>
        <Markdown voice="reply" native mark="two" text="One two." />
        <Markdown voice="you" native text="Mine." />
      </View>,
    );
    expect(screen.queryAllByTestId("native-text")).toHaveLength(0);
  });

  it("takes its height from the view, quotes what was picked, and opens a file's change or a web page", async () => {
    const onFile = jest.fn();
    const onQuote = jest.fn();
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(<Markdown voice="reply" native text="See `a.ts`." files={["src/a.ts"]} onFile={onFile} onQuote={onQuote} />);
    const [v] = views();
    expect(v.props.quotable).toBe(true);
    await act(async () => fireEvent(v, "onHeight", { nativeEvent: { height: 123 } }));
    expect(views()[0].props.style).toEqual({ height: 123 });
    await act(async () => fireEvent(views()[0], "onQuote", { nativeEvent: { text: "See" } }));
    expect(onQuote).toHaveBeenCalledWith("See");
    await act(async () => fireEvent(views()[0], "onLink", { nativeEvent: { url: `${FILE_LINK}src/a.ts` } }));
    expect(onFile).toHaveBeenCalledWith("src/a.ts");
    await act(async () => fireEvent(views()[0], "onLink", { nativeEvent: { url: "https://x.dev" } }));
    expect(open).toHaveBeenCalledWith("https://x.dev");
  });
});
