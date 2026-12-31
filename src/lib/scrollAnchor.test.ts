import { afterEach, describe, expect, it } from "vitest";
import { anchorOf, kept, scrollToAnchor } from "./scrollAnchor";

/**
 * A chat laid out by hand (jsdom has no layout): each turn is a prompt and rows of the given heights, stacked from
 * the top; the scroller's view starts at its scrollTop.
 */
function chat(turns: { id: string; head: number; rows: number[] }[]) {
  const scroller = document.createElement("div");
  let y = 0;
  const place = (el: HTMLElement, top: number, height: number) => {
    el.getBoundingClientRect = () => ({ top: top - scroller.scrollTop, bottom: top + height - scroller.scrollTop, height } as DOMRect);
  };
  for (const t of turns) {
    const section = document.createElement("section");
    section.dataset.turn = t.id;
    const start = y;
    const head = document.createElement("div");
    head.className = "turn-head";
    place(head, y, t.head);
    section.appendChild(head);
    y += t.head;
    for (const h of t.rows) {
      const row = document.createElement("div");
      place(row, y, h);
      section.appendChild(row);
      y += h;
    }
    place(section, start, y - start);
    scroller.appendChild(section);
  }
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 } as DOMRect);
  return scroller;
}

describe("a chat's place", () => {
  it("is the turn, the row and how far down it, and comes back to the same text when the rows' heights change", () => {
    const narrow = chat([
      { id: "t1", head: 40, rows: [200, 300] },
      { id: "t2", head: 40, rows: [400, 100] },
    ]);
    // Halfway down t2's first row: 40 + 200 + 300 + 40 + 200.
    narrow.scrollTop = 780;
    const anchor = anchorOf(narrow)!;
    expect(anchor).toMatchObject({ turn: "t2", row: 1, within: 0.5 });
    // Wider, every row is half as tall: the same place is 20 + 100 + 150 + 40 + 100 down, not 780.
    const wide = chat([
      { id: "t1", head: 40, rows: [100, 150] },
      { id: "t2", head: 40, rows: [200, 50] },
    ]);
    expect(scrollToAnchor(wide, anchor)).toBe(true);
    expect(wide.scrollTop).toBe(40 + 100 + 150 + 40 + 100);
  });

  it("is the prompt, and how far down it, when a long one is being read", () => {
    const scroller = chat([
      { id: "t1", head: 40, rows: [200] },
      { id: "t2", head: 60, rows: [100] },
    ]);
    scroller.scrollTop = 250;
    expect(anchorOf(scroller)).toMatchObject({ turn: "t2", row: 0, within: 10 / 60, px: 10 });
  });

  it("goes back to the row it was read at when rows before it in the turn were regrouped", () => {
    const scroller = chat([
      { id: "t1", head: 40, rows: [200] },
      { id: "t2", head: 40, rows: [100, 100, 200] },
    ]);
    // Halfway down t2's third row: 40 + 200 + 40 + 100 + 100 + 100.
    scroller.scrollTop = 580;
    const anchor = anchorOf(scroller)!;
    expect(anchor).toMatchObject({ turn: "t2", row: 3, within: 0.5 });
    // The two rows before it fold into one (a reply into the work above it): counted again, row 3 is no longer it.
    document.body.appendChild(scroller);
    const t2 = scroller.children[1] as HTMLElement;
    t2.removeChild(t2.children[2]);
    expect(scrollToAnchor(scroller, anchor)).toBe(true);
    // This layout is drawn by hand and doesn't move: the row read at is still at 580, so the view stays there (counted, row 3
    // would be gone, and the view would go to the turn's top).
    expect(scroller.scrollTop).toBe(580);
    scroller.remove();
  });

  it("leaves the view alone when the turn isn't there", () => {
    const scroller = chat([{ id: "t1", head: 40, rows: [200] }]);
    scroller.scrollTop = 30;
    expect(scrollToAnchor(scroller, { turn: "gone", row: 1, within: 0.5 })).toBe(false);
    expect(scroller.scrollTop).toBe(30);
  });
});

/** Where the view starts in the window. Not 0, so a box that isn't drawn (all zeros) is above it, as on the page. */
const VIEW = 100;

interface Box {
  top: number;
  height: number;
  width: number;
}

/** An element of `tag` inside `parent`, drawn where its `at` says in the scroller's content; `at` can be changed. */
function box(scroller: HTMLElement, parent: Element, top: number, height: number, tag = "p") {
  const el = document.createElement(tag);
  const at: Box = { top, height, width: 600 };
  el.getBoundingClientRect = () => {
    const y = at.height ? VIEW + at.top - scroller.scrollTop : 0;
    return { top: y, bottom: y + at.height, height: at.height, width: at.width } as DOMRect;
  };
  parent.appendChild(el);
  return { el, at };
}

/** One turn whose reply has three paragraphs of 300px, read 150px into the second. */
function reading(scrollTop = 450) {
  const scroller = document.createElement("div");
  scroller.getBoundingClientRect = () => ({ top: VIEW, bottom: VIEW + 400, height: 400, width: 600 }) as DOMRect;
  const turn = box(scroller, scroller, 0, 900, "section");
  turn.el.dataset.turn = "t1";
  const reply = box(scroller, turn.el, 0, 900, "div");
  const paragraphs = [0, 300, 600].map((top) => box(scroller, reply.el, top, 300));
  document.body.appendChild(scroller);
  scroller.scrollTop = scrollTop;
  return { scroller, turn, reply, paragraphs };
}

/** The reply's paragraphs stacked again at these heights, the row and turn as tall as they are together. */
function lay(chat: ReturnType<typeof reading>, heights: number[], width = 600) {
  let top = 0;
  chat.paragraphs.forEach((p, i) => {
    Object.assign(p.at, { top, height: heights[i], width });
    top += heights[i];
  });
  Object.assign(chat.reply.at, { height: top, width });
  Object.assign(chat.turn.at, { height: top, width });
}

describe("the page while the reply being read grows", () => {
  afterEach(() => document.body.replaceChildren());

  it("stays where it is when the reply grows below", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    lay(chat, [300, 300, 900]);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("stays when the paragraph being read is the one being written", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    lay(chat, [300, 800, 300]);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("moves with what grows above it in the same reply", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    lay(chat, [420, 300, 300]);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(570);
    // And what grows below after that moves nothing.
    lay(chat, [420, 300, 700]);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(570);
  });

  it("stays in the row when its paragraphs are drawn again, as when the turn ends", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    chat.reply.el.replaceChildren();
    chat.reply.at.height = 1400;
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("when the row being read is gone, goes near once and then holds still again", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    // The reply folds into the work above it, and the next one starts being written where it was.
    chat.reply.el.remove();
    const next = box(chat.scroller, chat.turn.el, 0, 300, "div");
    scrollToAnchor(chat.scroller, anchor);
    const landed = chat.scroller.scrollTop;
    next.at.height = chat.turn.at.height = 1500;
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(landed);
  });

  it("at another width keeps the same part of the paragraph, and still doesn't move with what grows below", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    lay(chat, [600, 600, 600], 300);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(900);
    lay(chat, [600, 900, 600], 300);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(900);
    // And back to the width it was: the same place in the paragraph as it is now.
    lay(chat, [300, 450, 300]);
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("comes back to the same text at the same width, however much longer the reply is by then", () => {
    const left = kept(anchorOf(reading().scroller)!);
    document.body.replaceChildren();
    const back = reading(0);
    lay(back, [300, 300, 1500]);
    scrollToAnchor(back.scroller, left);
    expect(back.scroller.scrollTop).toBe(450);
  });

  it("comes back at another width by how far down the row, and then holds on to what is there", () => {
    const left = kept(anchorOf(reading().scroller)!);
    document.body.replaceChildren();
    const back = reading(0);
    lay(back, [600, 600, 600], 300);
    scrollToAnchor(back.scroller, left);
    expect(back.scroller.scrollTop).toBe(900);
    lay(back, [600, 600, 1600], 300);
    scrollToAnchor(back.scroller, left);
    expect(back.scroller.scrollTop).toBe(900);
  });

  it("remembers where it is now, once it has moved with what grew above", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    lay(chat, [420, 300, 300]);
    scrollToAnchor(chat.scroller, anchor);
    const left = kept(anchor);
    document.body.replaceChildren();
    const back = reading(0);
    lay(back, [420, 300, 900]);
    scrollToAnchor(back.scroller, left);
    expect(back.scroller.scrollTop).toBe(570);
  });

  it("keeps no element of the page with a place kept for later", () => {
    expect(Object.values(kept(anchorOf(reading().scroller)!)).some((v) => typeof v === "object")).toBe(false);
  });

  it("is not lost while the chat is hidden", () => {
    const chat = reading();
    const anchor = anchorOf(chat.scroller)!;
    const boxes = [chat.turn, chat.reply, ...chat.paragraphs];
    const heights = boxes.map((b) => b.at.height);
    boxes.forEach((b) => (b.at.height = 0));
    scrollToAnchor(chat.scroller, anchor);
    boxes.forEach((b, i) => (b.at.height = heights[i]));
    // Shown again, the reply longer by then.
    lay(chat, [300, 300, 900]);
    chat.scroller.scrollTop = 0;
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("doesn't follow a box that scrolls by itself, as a command's live output does", () => {
    const chat = reading();
    chat.reply.el.replaceChildren();
    const output = box(chat.scroller, chat.reply.el, 300, 300, "div");
    output.el.style.overflowY = "auto";
    Object.defineProperty(output.el, "scrollHeight", { value: 2000 });
    Object.defineProperty(output.el, "clientHeight", { value: 300 });
    const line = box(chat.scroller, output.el, 420, 40);
    const anchor = anchorOf(chat.scroller)!;
    line.at.top -= 100;
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("doesn't hold on to what is pinned over the words, or to a piece of a line", () => {
    const chat = reading();
    const pinned = box(chat.scroller, chat.paragraphs[1].el, 450, 30, "div");
    pinned.el.style.position = "sticky";
    const word = box(chat.scroller, chat.paragraphs[1].el, 560, 20, "span");
    // As a browser has it (jsdom calls every element a block).
    word.el.style.display = "inline";
    const anchor = anchorOf(chat.scroller)!;
    pinned.at.top += 50;
    word.at.top += 70;
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(450);
  });

  it("holds the row below when read in the gap between two rows, so what grows above still counts", () => {
    const chat = reading();
    Object.assign(chat.turn.at, { height: 1200 });
    const work = box(chat.scroller, chat.turn.el, 912, 200, "div");
    chat.scroller.scrollTop = 905;
    const anchor = anchorOf(chat.scroller)!;
    work.at.top += 100;
    scrollToAnchor(chat.scroller, anchor);
    expect(chat.scroller.scrollTop).toBe(1005);
  });
});
