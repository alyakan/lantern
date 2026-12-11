import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { MAX_TEXT_SCALE, Segmented, Txt } from "./components";
import { lightColors } from "./theme";

describe("Txt", () => {
  it("follows the phone's text size, up to a limit", async () => {
    await render(<Txt>Hello</Txt>);
    expect(screen.getByText("Hello").props.maxFontSizeMultiplier).toBe(MAX_TEXT_SCALE);
  });

  it("lets a caller ask for a different limit", async () => {
    await render(<Txt maxFontSizeMultiplier={1.2}>Hi</Txt>);
    expect(screen.getByText("Hi").props.maxFontSizeMultiplier).toBe(1.2);
  });
});

describe("Segmented", () => {
  it("lights the one chosen as a chosen tile is, with the highlighter's edge, and keeps the others' room the same", async () => {
    await render(<Segmented label="List the chats" value="recent" onChange={() => {}} options={[{ id: "recent", label: "Recent" }, { id: "project", label: "Projects" }]} />);
    const on = StyleSheet.flatten(screen.getByRole("tab", { name: "Recent" }).props.style);
    const offTab = StyleSheet.flatten(screen.getByRole("tab", { name: "Projects" }).props.style);
    expect(on).toMatchObject({ borderWidth: 1.5, borderColor: lightColors.hi, backgroundColor: lightColors.hiSoft });
    // The same edge's room, unseen, so choosing one moves nothing.
    expect(offTab).toMatchObject({ borderWidth: 1.5, borderColor: "transparent", backgroundColor: "transparent" });
    expect(StyleSheet.flatten(screen.getByText("Recent").props.style).fontWeight).toBe("700");
    expect(StyleSheet.flatten(screen.getByText("Projects").props.style).fontWeight).toBe("500");
  });
});
