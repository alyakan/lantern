import Foundation
import LanternProtocol
import LanternSync
import Testing
@testable import LanternView

// threadIds.test.ts and threadLinks.test.tsx, ported.

private let ids: ThreadIds = [
    "w1": ThreadRef(slot: "w1", name: "Message box layout"),
    "w2": ThreadRef(slot: "s1002", name: "API docs"),
    "s56": ThreadRef(slot: "s56", name: "Login (v2)"),
]

private func titled(_ text: String) -> String { withThreadTitles(text, ids) }

private func linked(_ text: String) -> [Block] { linkThreads(parseMarkdown(text), ids) }

/// The threads linked in blocks, in order.
private func links(_ blocks: [Block]) -> [String] {
    func inSpans(_ spans: [Span]) -> [String] {
        spans.flatMap { span -> [String] in
            switch span {
            case let .thread(_, slot): [slot]
            case let .bold(_, inner?), let .italic(_, inner?), let .strike(_, inner?): inSpans(inner)
            default: []
            }
        }
    }
    return blocks.flatMap { block -> [String] in
        switch block {
        case let .heading(_, spans), let .paragraph(spans), let .quote(spans): inSpans(spans)
        case let .list(list): list.items.flatMap(inSpans)
        case let .table(table): (table.head + table.rows.flatMap(\.self)).flatMap(inSpans)
        case .code, .rule: []
        }
    }
}

@Suite("Threads named by their ids")
struct ThreadIdsTests {
    @Test func anIdBecomesItsThreadsTitle() {
        #expect(titled("w1 is done; ask w2, then s56.") == "Message box layout is done; ask API docs, then Login (v2).")
        #expect(titled("(w1) w2's branch, w1: merged, w1—ready") == "(Message box layout) API docs's branch, Message box layout: merged, Message box layout—ready")
        #expect(titled("w1/w2 are both done") == "Message box layout/API docs are both done")
    }

    @Test(arguments: ["w9 and s3 are strays", "W1 S56", "w123 aw1 w1a w1_b", "lantern/fix-w1 thread-w1-x", "src/w1/a.ts w1/notes ~/wt/w1", "w1.ts v2.w1 w1@x #w1 @w1", "a w1/w9 path", "w1=3"])
    func whatIsNoThreadsIdStaysAsWritten(_ text: String) {
        #expect(titled(text) == text)
        #expect(linkThreads([.text(text)], ids) == [.text(text)])
    }

    @Test func aTitleBesideItsIdIsSaidOnce() {
        for text in ["**Message box layout** (w1) is done", "**w1** (Message box layout) is done", "Message box layout (`w1`) is done", "\"Message box layout\" (w1) is done", "w1 (Message box layout) is done"] {
            let blocks = linked(text)
            guard case let .paragraph(spans) = blocks.first else { Issue.record("no paragraph"); continue }
            #expect(plainText(spans) == "Message box layout is done", "\(text)")
            #expect(links(blocks) == ["w1"], "\(text)")
        }
        #expect(titled("w1 \"Message box layout\" and s56 (Login (v2))") == "Message box layout and Login (v2)")
        #expect(titled("API docs (w1)") == "API docs (Message box layout)")
    }

    @Test func linksAreInWordsListsAndTablesButNotInCommandsCodeOrLinks() {
        #expect(links(linked("w1 is done.\n\n- **w2** needs you\n\n| Thread |\n| --- |\n| w1 |")) == ["w1", "s1002", "w1"])
        #expect(links(linked("See `w1`, run `ls w1`, [w1](https://x.dev)\n\n```\nw1\n```")) == ["w1"])
        #expect(linkThreads(parseMarkdown("w1 is done"), [:]) == parseMarkdown("w1 is done"))
    }

    @Test func aNoteLinksTheThreadItIsAbout() {
        let about = ThreadMention(id: "w1", name: "Message box layout")
        #expect(noteSpans("You messaged Message box layout: ask w2, not w9", about: about, ids) == [
            .text("You messaged "), .thread("Message box layout", slot: "w1"), .text(": ask "), .thread("API docs", slot: "s1002"), .text(", not w9"),
        ])
        #expect(noteSpans("Closed one stopped unexpectedly", about: ThreadMention(id: "w8", name: "Closed one"), ids) == [.text("Closed one stopped unexpectedly")])
    }

    // MARK: Which ids a chat knows

    private func chat(_ slot: String, _ title: String, lead: String? = nil) -> RemoteChat {
        RemoteChat(activeAt: 1, lastSeq: 1, lead: lead, project: "lantern", slot: slot, status: .idle, title: title)
    }

    private func known(_ items: [Item] = [], slot: String = "s1001", dropping: String? = nil) -> [String: String] {
        let chats = [chat("s1001", "Lead"), chat("s1002", "Login form", lead: "s1001"), chat("w101", "API docs", lead: "s1001"), chat("s1003", "Other", lead: "s7")]
        return threadIdsOf(chats.filter { $0.slot != dropping }, slot: slot, items: [items]).mapValues(\.slot)
    }

    private func note(_ text: String) -> Item { .user(UserItem(id: text, text: text, at: nil, sentBy: nil)) }

    @Test func aChatKnowsItsOwnThreads() {
        #expect(known() == ["s1002": "s1002", "w101": "w101"])
        #expect(known(slot: "w101") == ["s1002": "s1002", "w101": "w101"])
        #expect(known(slot: "s99") == [:])
        #expect(known(dropping: "w101") == ["s1002": "s1002"])
    }

    @Test func anIdFromBeforeARestartIsKnownByTheNameLanternGaveIt() {
        let live = ["s1002": "s1002", "w101": "w101"]
        #expect(known([note("[Lantern: thread \"Login form\" (w1) finished its turn. Its closing message, quoted (x): \"ok\"]")])["w1"] == "s1002")
        #expect(known([note("[Lantern: the user started your suggested thread \"Login form\" (s3) as thread w4, with your brief.]")]) == live.merging(["w4": "s1002"]) { a, _ in a })
        // Two threads had it, its thread is gone, or only an agent says so.
        #expect(known([note("[Lantern: thread \"Login form\" (w1) stopped unexpectedly.]"), note("[Lantern: thread \"API docs\" (w1) stopped unexpectedly.]"), note("[Lantern: thread \"Closed one\" (w2) stopped unexpectedly.]")]) == live)
        #expect(known([.assistant(AssistantItem(id: "a", text: "[Lantern: thread \"Login form\" (w1) stopped unexpectedly.]", streaming: false))]) == live)
    }
}
