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
  it("puts the one chosen on a raised neutral capsule, not saffron (saffron is for what you act on)", async () => {
    await render(<Segmented label="List the chats" value="recent" onChange={() => {}} options={[{ id: "recent", label: "Recent" }, { id: "project", label: "Projects" }]} />);
    const on = StyleSheet.flatten(screen.getByRole("tab", { name: "Recent" }).props.style);
    const offTab = StyleSheet.flatten(screen.getByRole("tab", { name: "Projects" }).props.style);
    expect(on).toMatchObject({ backgroundColor: "#ffffff" });
    expect(on.borderColor).toBeUndefined();
    expect(offTab).toMatchObject({ backgroundColor: "transparent" });
    expect(StyleSheet.flatten(screen.getByText("Recent").props.style).fontWeight).toBe("600");
    expect(StyleSheet.flatten(screen.getByText("Projects").props.style).fontWeight).toBe("500");
  });
});
