import LanternProtocol
import LanternSync
import Testing
@testable import LanternView

@Suite("A coordinator's updates")
struct UpdateTests {
    private func reply(_ lines: [(HighlightKind, String)], text: String = "All of it.") -> Item {
        .assistant(AssistantItem(id: "a", text: text, streaming: false, highlights: Highlights(headline: "The release is ready.", lines: lines.map { HighlightLine(kind: $0.0, text: $0.1) }, more: 1)))
    }

    private func update(_ item: Item, _ threads: [String]?) -> UpdateRow? {
        for row in timeline([item], threads: threads) { if case let .update(u) = row { return u } }
        return nil
    }

    @Test func aCoordinatorsCardIsItsUpdate() throws {
        let u = try #require(update(reply([(.ask, "Publish?"), (.problem, "Docs: not checked"), (.point, "Login form: merged")]), ["Docs", "Login form"]))
        #expect(u.headline == "The release is ready.")
        #expect(u.needs == [UpdateLine(kind: .ask, thread: nil, text: "Publish?"), UpdateLine(kind: .problem, thread: "Docs", text: "not checked")])
        #expect(u.done == [UpdateLine(kind: .done, thread: "Login form", text: "merged")])
        #expect(u.more == 1 && u.hasWords)
    }

    /// A widget of shapes alone leaves no words, and the update stands in the reply's place: "Read it all" is the only way to it.
    @Test func anUpdateWithOnlyAWidgetStillOffersAllOfIt() throws {
        let widget = ReplyPart(text: "", widget: Widget(done: true, source: "<svg><rect width=\"9\" height=\"9\"/></svg>", title: ""))
        let said = AssistantItem(id: "a", text: "", streaming: false, highlights: Highlights(headline: "The week is drawn.", lines: [], more: 0), parts: [widget])
        #expect(try #require(update(.assistant(said), ["Docs"])).hasWords)
    }

    /// A question or a to-do that only says there is none is not one, so nothing in the update needs the user.
    @Test(arguments: ["", "  ", "none", "None.", "N/A", "n/a", "-", "\u{2014}", "none \u{2014} everything is merged", "N/A - nothing to test", "Docs: none"])
    func anAskThatSaysNothingIsNone(_ said: String) throws {
        let u = try #require(update(reply([(.ask, said), (.todo, said), (.problem, "Docs: not checked"), (.point, "Login form: merged")]), ["Docs", "Login form"]))
        #expect(u.needs == [UpdateLine(kind: .problem, thread: "Docs", text: "not checked")])
        #expect(u.done.count == 1)
    }

    @Test(arguments: ["None of the tests pass, look?", "Nonetheless, publish?", "n/a shows on the phone, fix it?", "-2 GB is left, clear the cache?", "None-interactive mode, keep it?"])
    func anAskThatOnlyStartsLikeNoneIsStillOne(_ said: String) throws {
        let u = try #require(update(reply([(.ask, said), (.todo, said)]), []))
        #expect(u.needs.map(\.text) == [said, said])
    }

    @Test func anyOtherReplyStaysAReply() {
        #expect(update(reply([(.ask, "Publish?")]), nil) == nil, "not a coordinator")
        #expect(update(.assistant(AssistantItem(id: "a", text: "Done.", streaming: false)), ["Docs"]) == nil, "no card")
    }

    @Test func aLineIsAboutAThreadOnlyWhenItStartsWithItsName() throws {
        let lines = ["Login: fixed", "login form \u{2014} merged", "Login form tests pass", "Other: fixed", "Login form:"]
        let u = try #require(update(reply(lines.map { (.point, $0) }), ["Login", "Login form"]))
        #expect(u.done.map(\.thread) == ["Login", "Login form", nil, nil, nil])
        #expect(u.done.map(\.text) == ["fixed", "merged", "Login form tests pass", "Other: fixed", "Login form:"])
    }

    @Test func aTurnThatEndsOnOneKeepsNoLineOfItsOwn() {
        let turn = Item.turn(TurnItem(id: "t", isError: false, stopped: false, result: nil, durationMs: 4000))
        #expect(timeline([reply([]), turn], threads: []).map(\.kind) == [.update])
    }
}
