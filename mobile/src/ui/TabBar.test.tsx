import { useState } from "react";
import { StyleSheet } from "react-native";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { renderWith } from "../test/render";
import { TabBar, type TabChoice } from "./TabBar";
import { useColors } from "./theme";

const tabs: TabChoice[] = [
  { id: "chats", label: "Chats" },
  { id: "work", label: "Work" },
  { id: "insights", label: "Insights" },
];

describe("the tab bar's circle", () => {
  it.each(["chats", "work", "insights"] as const)("starts a new chat on %s, typed or held to talk", async (tab) => {
    const onCompose = jest.fn();
    const onComposeVoice = jest.fn();
    await renderWith(<TabBar tabs={tabs} value={tab} onChange={jest.fn()} onCompose={onCompose} onComposeVoice={onComposeVoice} />);
    expect(screen.queryByRole("button", { name: "Search chats" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "New chat" }));
    expect(onCompose).toHaveBeenCalledTimes(1);
    await fireEvent(screen.getByRole("button", { name: "New chat" }), "longPress");
    expect(onComposeVoice).toHaveBeenCalledTimes(1);
  });
});

describe("how the tab bar looks", () => {
  it("draws New chat as the design system's round saffron button", async () => {
    let hi = "";
    function Probe() {
      hi = useColors().hi;
      return null;
    }
    await renderWith(
      <>
        <Probe />
        <TabBar tabs={tabs} value="chats" onChange={jest.fn()} onCompose={jest.fn()} onComposeVoice={jest.fn()} />
      </>,
    );
    expect(StyleSheet.flatten(screen.getByTestId("new-chat-button").props.style).backgroundColor).toBe(hi);
  });

  it("keeps one round for the chosen tab, laid under the tabs, that moves to the tab chosen next", async () => {
    // One bar, re-rendered with another tab chosen, inside the providers renderWith gives.
    let choose: (tab: TabChoice["id"]) => void = () => {};
    function Holder() {
      const [value, setValue] = useState<TabChoice["id"]>("chats");
      choose = setValue;
      return <TabBar tabs={tabs} value={value} onChange={jest.fn()} onCompose={jest.fn()} onComposeVoice={jest.fn()} />;
    }
    await renderWith(<Holder />);
    // Laid out 308 points wide.
    await act(async () => screen.getByTestId("tab-list").props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 308, height: 64 } } }));
    const lens = () => screen.getByTestId("tab-lens", { includeHiddenElements: true });
    // Three tabs in 308 points: each (308 - 8 - 8) / 3 wide.
    expect(StyleSheet.flatten(lens().props.style).width).toBeCloseTo(292 / 3);
    await act(async () => choose("insights"));
    // The same round, moved two tabs along (at once in a test: motion is skipped).
    const moved = StyleSheet.flatten(lens().props.style).transform as { translateX: number }[];
    expect(moved[0].translateX).toBeCloseTo(2 * (292 / 3 + 4));
  });
});
