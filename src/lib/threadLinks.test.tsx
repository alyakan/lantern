import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AgentText } from "../components/AgentText";
import { ChatStream } from "../components/ChatStream";
import { Md, MdStream } from "../components/Md";
import type { ChatItem } from "../store";
import { ThreadLinksProvider } from "./threadLinks";

const ids = new Map([
  ["w1", { slot: "w1", name: "Message box layout" }],
  ["w2", { slot: "s1002", name: "API docs" }],
]);
const open = vi.fn();
const draw = (what: React.ReactNode, known: typeof ids | null = ids) => render(<ThreadLinksProvider ids={known} open={open}>{what}</ThreadLinksProvider>).container;
const links = () => screen.queryAllByRole("link").map((l) => l.textContent);

describe("a thread named by its id", () => {
  it("is a link with its title that opens it, by click and by Enter", () => {
    const box = draw(<MdStream>{"w1 is done.\n\n- **w2** needs you\n\n| Thread |\n| --- |\n| w1 |"}</MdStream>);
    expect(links()).toEqual(["Message box layout", "API docs", "Message box layout"]);
    expect(box.textContent).not.toMatch(/w[12]/);
    fireEvent.click(screen.getAllByRole("link")[0]);
    expect(open).toHaveBeenLastCalledWith("w1");
    fireEvent.keyDown(screen.getAllByRole("link")[1], { key: "Enter" });
    expect(open).toHaveBeenLastCalledWith("s1002");
  });

  it("is one in `code` too, but not in a command, a code block, a link's words or what the person typed", () => {
    draw(<Md>{"See `w1`, run `ls w1`, [w1](https://x.dev)\n\n```\nw1\n```"}</Md>);
    expect(links()).toEqual(["Message box layout", "w1"]);
    draw(<Md asTyped>{"what does w2 do"}</Md>);
    expect(screen.getByText("what does w2 do")).toBeInTheDocument();
  });

  it("isn't named twice when its title is beside it", () => {
    for (const text of ["**Message box layout** (w1) is done", "**w1** (Message box layout) is done", "Message box layout (`w1`) is done", '"Message box layout" (w1) is done']) {
      const { container, unmount } = render(<ThreadLinksProvider ids={ids} open={open}><Md>{text}</Md></ThreadLinksProvider>);
      expect(container.textContent).toBe("Message box layout is done");
      expect(links()).toEqual(["Message box layout"]);
      unmount();
    }
  });

  it("is plain text when no thread has that id, or the chat has no threads", () => {
    expect(draw(<Md>{"w9 and s16 are strays"}</Md>).textContent).toBe("w9 and s16 are strays");
    expect(draw(<Md>{"w1 is done"}</Md>, null).textContent).toBe("w1 is done");
    expect(links()).toEqual([]);
  });

  it("reads as its title in a question, whose words are a button's", () => {
    expect(draw(<AgentText>{"Merge w1 before w2?"}</AgentText>).textContent).toBe("Merge Message box layout before API docs?");
    expect(links()).toEqual([]);
  });
});

it("Lantern's notes link the thread they are about, and those a report names", () => {
  const note = (id: string, text: string): ChatItem => ({ type: "user", id, text, auto: true });
  const said = 'finished its turn. Its closing message, quoted (x): "Done. Waits on w2."]';
  const items = [note("u1", '[Lantern: the user messaged thread "Message box layout" (w1) directly. They wrote (quoted): "ask w2, not w9"]'), note("u2", `[Lantern: thread "Message box layout" (w1) ${said}`)];
  const box = draw(<ChatStream items={items} folder={null} onDecide={() => {}} onOpenFile={() => {}} threadNamed={() => "w1"} onOpenThread={open} />);
  expect(box.querySelector(".auto-turn")!.textContent).toBe("You messaged Message box layout: ask API docs, not w9");
  expect(links()).toEqual(["Message box layout", "API docs"]);
  fireEvent.click(screen.getByRole("button", { name: /finished.*Details/ }));
  expect(links()).toEqual(["Message box layout", "API docs", "API docs"]);
});
