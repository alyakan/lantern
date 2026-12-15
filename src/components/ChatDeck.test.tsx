import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ChatItem } from "../store";
import { ChatStream } from "./ChatStream";
import { rememberMarks } from "../lib/deck";

vi.mock("../api", () => ({ api: { userName: () => Promise.resolve("Ada Lovelace"), changeSummary: () => Promise.resolve([]), exportText: () => Promise.resolve(null) } }));

// A chat on the Chat workflow (a coordinator, a thread, any chat) where Claude wrote a deck because the user asked for flash
// cards: the phone draws it as a deck, and so must the Mac.
const DECK = `# Design deck — Child org switcher
## Card 1 — One session belongs to one org
Switching swaps the whole session.
### Why
A session per org keeps each org's data apart.
## Card 2 — The menu row opens the switcher
Hidden for users with one org.`;
const turnEnd = (id: string): ChatItem => ({ type: "turn", id, isError: false, stopped: false, result: null, durationMs: 1, denied: 0 });
const asked: ChatItem[] = [{ type: "user", id: "u1", text: "Take me through it with flash cards", turn: 0 }, { type: "assistant", id: "a1", text: DECK }, turnEnd("t1")];
const handlers = { onDecide: () => {}, onOpenFile: () => {} };
const deck = () => document.querySelector<HTMLElement>(".chat-deck")!;

describe("a deck in a Chat chat", () => {
  beforeEach(() => rememberMarks("chat:s1", {}));

  it("is drawn as a deck of cards, not as the markdown Claude wrote", () => {
    render(<ChatStream items={asked} folder={null} sections {...handlers} decks={{ onSend: vi.fn(), idle: true }} />);
    expect(deck()).not.toBeNull();
    expect(within(deck()).getByRole("heading", { name: "One session belongs to one org" })).toBeInTheDocument();
    expect(screen.queryByText(/## Card 1/)).toBeNull();
  });

  it("marks each card and sends the deck back once", () => {
    const onSend = vi.fn();
    render(<ChatStream items={asked} folder={null} sections {...handlers} decks={{ onSend, idle: true }} />);
    fireEvent.click(within(deck()).getByRole("button", { name: "Got it →" }));
    expect(within(deck()).getByRole("heading", { name: "The menu row opens the switcher" })).toBeInTheDocument();
    fireEvent.click(within(deck()).getByRole("button", { name: "Got it →" }));
    fireEvent.click(within(deck()).getByRole("button", { name: "Send the deck →" }));
    expect(onSend).toHaveBeenCalledWith("Deck answers — Design deck\nCard 1: Got it.\nCard 2: Got it.");
  });

  it("shows a sent deck with the marks it was sent with, and nothing to mark", () => {
    const sent: ChatItem[] = [...asked, { type: "user", id: "u2", text: "Deck answers — Design deck\nCard 1: Got it.\nCard 2: Change: say who sees it.", turn: 1 }, { type: "assistant", id: "a2", text: "Noted." }];
    render(<ChatStream items={sent} folder={null} sections {...handlers} decks={{ onSend: vi.fn(), idle: true }} />);
    expect(within(deck()).getByText("Sent")).toBeInTheDocument();
    expect(within(deck()).queryByRole("button", { name: "Got it →" })).toBeNull();
  });

  it("can't be marked while Claude is working", () => {
    render(<ChatStream items={asked} folder={null} sections {...handlers} decks={{ onSend: vi.fn(), idle: false }} />);
    expect(within(deck()).queryByRole("button", { name: "Got it →" })).toBeNull();
  });

  it("closes when the conversation moves on without it, as the phone does", () => {
    const movedOn: ChatItem[] = [...asked, { type: "user", id: "u2", text: "Actually, show me the database first", turn: 1 }, { type: "assistant", id: "a2", text: "Here it is." }];
    render(<ChatStream items={movedOn} folder={null} sections {...handlers} decks={{ onSend: vi.fn(), idle: true }} />);
    expect(within(deck()).queryByRole("button", { name: "Got it →" })).toBeNull();
  });

  it("closes when Claude writes a page after it", () => {
    const paged: ChatItem[] = [...asked, { type: "assistant", id: "a2", text: "# Summary — the switcher in two parts\nAll done." }];
    render(<ChatStream items={paged} folder={null} sections {...handlers} decks={{ onSend: vi.fn(), idle: true }} />);
    expect(within(deck()).queryByRole("button", { name: "Got it →" })).toBeNull();
  });

  it("stays open after a question about one of its cards, and after Lantern's own notes", () => {
    const asks: ChatItem[] = [
      ...asked,
      { type: "user", id: "u2", text: "About card 1 — One session belongs to one org: why not one per user?", turn: 1 },
      { type: "assistant", id: "a2", text: "Because each org has its own data." },
      { type: "user", id: "u3", text: '[Lantern: thread "Re-test" (w5) finished its turn.]', auto: true },
    ];
    render(<ChatStream items={asks} folder={null} sections {...handlers} decks={{ onSend: vi.fn(), idle: true }} />);
    expect(within(deck()).getByRole("button", { name: "Got it →" })).toBeInTheDocument();
  });

  it("opens a rewrite that streams in on its first changed card, until you move", () => {
    const rewrite = (text: string): ChatItem[] => [...asked, { type: "user", id: "u2", text: "Deck answers — Design deck\nCard 1: Got it.\nCard 2: Change: say who sees it.", turn: 1 }, { type: "assistant", id: "a2", text }];
    const head = DECK.split("\n## Card 2")[0];
    const { rerender } = render(<ChatStream items={rewrite(head)} folder={null} sections live {...handlers} decks={{ onSend: vi.fn(), idle: false }} />);
    const newest = () => document.querySelectorAll<HTMLElement>(".chat-deck")[1];
    rerender(<ChatStream items={rewrite(`${head}\n## Card 2 — The menu row opens the switcher (changed)\nShown to users with two orgs or more.`)} folder={null} sections live {...handlers} decks={{ onSend: vi.fn(), idle: false }} />);
    expect(within(newest()).getByRole("heading", { name: "The menu row opens the switcher" })).toBeInTheDocument();
  });

  it("stays markdown where no deck can be answered (a step's output, a page's discussion)", () => {
    render(<ChatStream items={asked} folder={null} {...handlers} />);
    expect(document.querySelector(".chat-deck")).toBeNull();
  });
});
