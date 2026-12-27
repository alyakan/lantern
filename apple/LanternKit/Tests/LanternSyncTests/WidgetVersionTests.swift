import Foundation
import LanternProtocol
import LanternSync
import Testing

/// A Mac and a phone a release apart: the reply is in its words, with nothing lost and nothing odd. (The Mac's side of it,
/// sending widgets only to a phone that says it draws them, is in src-tauri's gateway tests.)
@Suite("Widgets between versions")
struct WidgetVersionTests {
    private func event(_ json: String) throws -> RemoteEvent {
        try JSONDecoder().decode(RemoteEvent.self, from: Data(json.utf8))
    }

    private func reply(_ events: [String]) throws -> AssistantItem? {
        let state = try events.enumerated().reduce(SyncState()) { state, numbered in
            try reduce(state, .pushed(.event(.init(event: event(numbered.element), seq: numbered.offset + 1, slot: "a"))))
        }
        return state.views["a"]?.items.compactMap { if case let .assistant(a) = $0 { a } else { nil } }.last
    }

    /// An older Mac sends a reply with no widget events and no parts: it is drawn as its words.
    @Test func aReplyFromAMacThatKnowsNoWidgetsIsItsWords() throws {
        let read = try reply([
            #"{"kind":"text_delta","block_id":"b","text":"Two ways. "}"#,
            #"{"kind":"assistant_text","block_id":"b","text":"Two ways. The second is better."}"#,
        ])
        let item = try #require(read)
        #expect(item.text == "Two ways. The second is better.")
        #expect(item.parts == nil)
        #expect(replySegments(item) == nil)
    }

    /// What a phone before this one does with `widgets`: a kind it doesn't know changes nothing it has.
    @Test func aKindThePhoneDoesNotKnowChangesNothing() throws {
        let words = [#"{"kind":"assistant_text","block_id":"b","text":"In words."}"#]
        let unknown = #"{"kind":"a_later_kind","block_id":"b","parts":[{"text":"In words."}]}"#
        #expect(try event(unknown) == .unknown("a_later_kind"))
        #expect(try reply(words + [unknown]) == reply(words))
    }

    @Test func aFieldThePhoneDoesNotKnowIsPassedOver() throws {
        let item = try reply([#"{"kind":"assistant_text","block_id":"b","text":"In words.","later":{"more":[1,2]}}"#])
        #expect(item?.text == "In words.")
    }

    /// A chat the phone kept before it could draw widgets has no `parts` in it.
    @Test func aReplyKeptBeforeWidgetsIsStillRead() throws {
        let kept = try JSONDecoder().decode(AssistantItem.self, from: Data(#"{"id":"b","text":"Kept.","streaming":false}"#.utf8))
        #expect(kept == AssistantItem(id: "b", text: "Kept.", streaming: false))
    }
}
