import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { MAX_TEXT_SCALE, Segmented, Txt } from "./components";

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
  it("is the system's own on iOS: a segmented picker of the choices, the chosen one selected, and a press picks another", async () => {
    const onChange = jest.fn();
    await render(<Segmented label="List the chats" value="recent" onChange={onChange} options={[{ id: "recent", label: "Recent" }, { id: "project", label: "Projects" }]} />);
    expect(screen.getByRole("tab", { name: "Recent" }).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole("tab", { name: "Projects" }).props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(screen.getByRole("tab", { name: "Projects" }));
    expect(onChange).toHaveBeenCalledWith("project");
  });

  it("is drawn when a choice can't be taken now, the chosen one on a raised neutral capsule (saffron is for what you act on)", async () => {
    await render(<Segmented label="Range" value="day" onChange={() => {}} options={[{ id: "day", label: "Today" }, { id: "week", label: "Week", off: true }]} />);
    const on = StyleSheet.flatten(screen.getByRole("tab", { name: "Today" }).props.style);
    expect(on).toMatchObject({ backgroundColor: "#ffffff" });
    expect(on.borderColor).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByText("Today").props.style).fontWeight).toBe("600");
  });
});
