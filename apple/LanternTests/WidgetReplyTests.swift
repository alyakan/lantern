import LanternProtocol
import LanternSync
import SwiftUI
import Testing
import UIKit
import WebKit
@testable import Lantern
@testable import LanternView

/// A reply's widgets are drawn wherever the reply is read whole, and a widget's view is only ever in one of those places.
@MainActor
@Suite("A reply with a widget", .serialized)
struct WidgetReplyTests {
    /// The `widget-worked` fixture: steps, a long reply with two widgets, the turn's end.
    private var worked: [Item] { WidgetSamples.chat("widget-worked", now: 0).items }

    private var reply: AssistantItem { WidgetSamples.workedReply }

    /// A reply with one widget.
    private var one: AssistantItem {
        var item = WidgetSamples.workedReply
        item.parts = item.parts.map { Array($0.prefix(2)) }
        item.text = item.parts?.map(\.text).joined() ?? ""
        return item
    }

    @MainActor @Observable
    final class Shown {
        var row: TimelineRow?
        var over = false
    }

    private struct Rows: View {
        let slot: String
        let shown: Shown

        var body: some View {
            ScrollView {
                if let row = shown.row { TimelineRowView(row: row, actions: ChatActions(slot: slot), now: 0) }
            }
        }
    }

    /// A page over the chat, above, and the chat under it, below: where the widget's view is tells whose it is.
    private struct Places: View {
        let item: AssistantItem
        let shown: Shown

        var body: some View {
            VStack(spacing: 0) {
                Group {
                    if shown.over {
                        ScrollView { ReplyView(slot: "twice", item: item) }.environment(\.overChat, true)
                    } else {
                        Color.clear
                    }
                }
                .frame(height: 700)
                ScrollView { ReplyView(slot: "twice", item: item) }.frame(height: 700)
            }
            .ignoresSafeArea()
        }
    }

    @Test func theCardOfATurnThatDidWorkDrawsThem() async throws {
        let row = try #require(timeline(worked).first { $0.kind == .summary })
        let window = try window(ScrollView { TimelineRowView(row: row, actions: ChatActions(slot: "card"), now: 0) })
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
    }

    @Test func aReplyKeepsItsViewsAsTheTurnEnds() async throws {
        let items = worked
        let going = try #require(timeline(Array(items.dropLast())).last)
        let ended = try #require(timeline(items).last)
        #expect(going.kind == .assistant && ended.kind == .summary && going.id == ended.id)
        let shown = Shown()
        shown.row = going
        let window = try window(Rows(slot: "ends", shown: shown))
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
        try await Task.sleep(for: .milliseconds(900))
        let before = webs(window)
        shown.row = ended
        try await Task.sleep(for: .milliseconds(900))
        #expect(webs(window).map(ObjectIdentifier.init) == before.map(ObjectIdentifier.init), "a widget was drawn again, or lost, as the reply finished")
    }

    @Test func readItAllDrawsThem() async throws {
        let row = UpdateRow(item: reply, headline: "The week is counted.", needs: [], done: [], more: 0, hasWords: true, files: [])
        let window = try window(UpdatePage(slot: "read", row: row, openFile: { _ in }))
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
    }

    @Test func aHighlightCardTurnedOverDrawsThem() async throws {
        var view = ChatView()
        view.items = worked
        let page = try #require(highlightPages(view, most: 1).first)
        let window = try window(HighlightCard(slot: "back", page: page, turned: true, turn: {}))
        defer { close(window) }
        try await until("its two widgets are drawn") { webs(window).count == 2 }
    }

    @Test func aWidgetIsInOnePlaceAtATime() async throws {
        let shown = Shown()
        let window = try window(Places(item: one, shown: shown))
        defer { close(window) }
        /// Whether each widget's view on screen is in the top half, where the page is.
        func above() -> [Bool] { webs(window).map { $0.convert($0.bounds, to: window).midY < 700 } }
        try await until("it is drawn in the chat") { above() == [false] }
        // Over and back several times: which of the two SwiftUI brings up to date last is not the same every time.
        for turn in 1 ... 8 {
            shown.over = true
            try await until("the page over the chat has it, turn \(turn)") { above() == [true] }
            // It settles and is measured again: the chat under the page doesn't take it back.
            try await Task.sleep(for: .milliseconds(turn == 1 ? 1500 : 200))
            #expect(above() == [true], "turn \(turn)")
            shown.over = false
            try await until("the chat has it again, turn \(turn)") { above() == [false] }
        }
    }

    // MARK: -

    /// Tall enough that everything in it is in view.
    private func window(_ view: some View) throws -> UIWindow {
        WidgetBox.scripts = WidgetBox.shippedScripts
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 1400)
        window.rootViewController = UIHostingController(rootView: view.themed().environment(Fixture.chat.model(appVersion: "1")))
        window.makeKeyAndVisible()
        return window
    }

    private func close(_ window: UIWindow) {
        window.isHidden = true
        window.rootViewController = nil
    }

    private func webs(_ view: UIView) -> [WKWebView] {
        ((view as? WKWebView).map { [$0] } ?? []) + view.subviews.flatMap { webs($0) }
    }

    private func until(_ what: String, _ met: () -> Bool) async throws {
        for _ in 0 ..< 100 where !met() { try await Task.sleep(for: .milliseconds(50)) }
        try #require(met(), "never: \(what)")
    }
}
