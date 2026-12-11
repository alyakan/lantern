import { fireEvent, screen } from "@testing-library/react-native";
import { renderWith } from "../test/render";
import { TabBar, type TabChoice } from "./TabBar";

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
