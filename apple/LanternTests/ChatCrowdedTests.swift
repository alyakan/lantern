import LanternProtocol
import LanternStore
import LanternSync
@testable import LanternView
import SwiftUI
import Testing
import UIKit
@testable import Lantern

/// Every kind of row the chat and its foot can draw, each filled with what does not wrap: a long word, a long address, a long
/// line of code, a wide table, long names. None of them may ask for more than the room it is given, or widen the page.
enum Crowded: String, CaseIterable, Sendable {
    case reply, diagram, bubble, failed, summary, steps, prompts, decided, desktop, turns, shell, compact, hook, notes, deck, page, days
    case suggestions, threadCards, plan, paused, asleep, box, docked, story

    static let word = String(repeating: "unbroken", count: 30)
    static let address = "https://example.com/" + String(repeating: "segment/", count: 20) + "?q=" + String(repeating: "value", count: 10)
    static let codeLine = "let total = " + String(repeating: "something + ", count: 20) + "rest"
    /// Words the page test looks for, to know the chat is drawn.
    static let marker = "marker words here"

    private static func said(_ id: String, _ text: String) -> Item { .assistant(AssistantItem(id: id, text: text, streaming: false)) }
    private static func you(_ id: String, _ text: String, at: Int? = nil) -> Item { .user(UserItem(id: id, text: text, at: at, sentBy: nil)) }
    private static func step(_ id: String, _ name: String, _ summary: String = "", isError: Bool = false, edits: [FileEdit] = [], tests: StepTests? = nil) -> Item {
        var s = StepItem(id: id, name: name, summary: summary)
        (s.done, s.isError, s.edits, s.tests) = (true, isError, edits, tests)
        return .step(s)
    }

    private static func prompt(_ id: String, _ tool: String, _ input: JSONValue, _ state: PromptState = .open, answer: String? = nil, by: String? = nil) -> Item {
        .prompt(PromptItem(id: id, toolName: tool, input: input, state: state, by: by, answer: answer))
    }

    private static var question: JSONValue {
        .object(["questions": .array([.object([
            "question": .string("Which of \(word) should it be?"), "header": .string(word), "multiSelect": .bool(false),
            "options": .array([.object(["label": .string(word), "description": .string(address)]), .object(["label": .string("The other one"), "description": .string(word)])]),
        ])])])
    }

    private static var approval: JSONValue { .object(["action": .string("Push \(word) to \(address)"), "details": .string(word)]) }

    /// The chat\u{2019}s items for this case (the foot\u{2019}s own cases have none of their own).
    var items: [Item] {
        let word = Self.word, address = Self.address, codeLine = Self.codeLine
        let now = Int(Date().timeIntervalSince1970 * 1000)
        switch self {
        case .reply:
            return [Self.said("r", """
            # A heading \(word)

            ## Another \(address)

            Words \(word) and \(address) and `\(word)` in **\(word)**.

            - item \(word)
              - nested \(address)
            12345. numbered \(word)
            - [x] ticked \(word)

            > quoted \(word)

            | \(word) | b | c | d | e | f |
            |---|---|---|---|---|---|
            | \(address) | some words in a cell | 1234567890 | x | y | z |

            ```swift:apple/\(word)/File.swift
            \(codeLine)
            ```

            ---

            [a link \(word)](\(address))
            """)]
        case .diagram:
            return [Self.said("g", """
            ```mermaid
            flowchart LR
              A[\(word)] --> B[Second] --> C[Third] --> D[Fourth] --> E[Fifth] --> F[Sixth]
            ```

            ```svg
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 60"><rect width="2000" height="60" fill="#0b6e8f"/></svg>
            ```

            ```mermaid
            not a diagram \(word)
            ```
            """)]
        case .bubble:
            return [
                Self.you("u1", "\(word) \(address)"),
                Self.you("u2", "- \(word)\n- \(address)\n10. \(word)"),
                Self.you("u3", "Look:\n\n```\(word) \(address)\n\(codeLine)\n```"),
                Self.you("u4", String(repeating: "\(word) ", count: 40)),
                Self.you("u5", "```swift\n" + String(repeating: codeLine + "\n", count: 30) + "```"),
            ]
        case .failed:
            var failed = UserItem(id: "u1", text: "Hello", at: now, sentBy: nil)
            (failed.failed, failed.images) = ("Your Mac said no: \(word)", 12)
            var held = UserItem(id: "u2", text: "Later", at: now, sentBy: nil)
            (held.held, held.images) = (true, 1)
            var photos = UserItem(id: "u3", text: "", at: now, sentBy: nil)
            photos.images = 12
            return [.user(failed), .user(held), .user(photos)]
        case .summary:
            return [
                Self.you("u", "Go"),
                Self.step("e", "Edit", "a.swift", edits: (0 ..< 40).map { FileEdit(path: "\(word)/\($0).swift", created: false, added: 123_456, removed: 123_456) }),
                Self.step("t", "Bash", "swift test", tests: StepTests(passed: 1_234_567, failed: 0, skipped: 0)),
                Self.said("a", "Done with \(word)."),
                .turn(TurnItem(id: "d", isError: false, result: "ok", durationMs: 360_000_000)),
                Self.you("u2", "Again"),
                Self.step("e2", "Write", "b.swift", edits: [FileEdit(path: "b.swift", created: true, added: 999_999, removed: 0)]),
                Self.step("t2", "Bash", "swift test", tests: StepTests(passed: 1, failed: 1_234_567, skipped: 0)),
                Self.said("a2", "It failed."),
                .turn(TurnItem(id: "d2", isError: false, result: "ok", durationMs: 360_000_000)),
            ]
        case .steps:
            let tools = ["Read", "Bash", "Skill", "Edit", "Grep", "Glob", "WebSearch", "WebFetch", "Task", "Write", "mcp__\(word)__\(word)"]
            return [Self.you("u", "Go")]
                + (0 ..< 44).map { Self.step("s\($0)", tools[$0 % tools.count], word, isError: $0 == 3) }
                + [Self.said("n", "A note \(word)"), Self.step("last", "Bash", word), .turn(TurnItem(id: "d", isError: false, result: "ok", durationMs: 360_000_000))]
        case .prompts:
            // Open ones: the last that docks is asked where the box is, the others are cards in the chat.
            return [
                Self.prompt("p1", "Bash", .object(["command": .string(codeLine), "description": .string(word)])),
                Self.prompt("p2", approvalTool, Self.approval),
                Self.prompt("p3", variationsTool, Fixture.variationsInput),
                Self.prompt("p4", knobsTool, Fixture.knobsInput),
                Self.prompt("p5", "ExitPlanMode", .object(["plan": .string("# \(word)\n\n\(address)")])),
                Self.prompt("p6", "mcp__\(word)__do", .object(["\(word)": .string(address)])),
                Self.prompt("p7", "AskUserQuestion", Self.question),
            ]
        case .decided:
            return [
                Self.prompt("p1", "AskUserQuestion", Self.question, .allowed, answer: word, by: word),
                Self.prompt("p2", "Bash", .object(["command": .string(codeLine)]), .denied, by: word),
                Self.prompt("p3", approvalTool, Self.approval, .withdrawn),
            ]
        case .desktop:
            return [.desktop(DesktopItem(id: "d", what: "\(word) \(address)"))]
        case .turns:
            return [
                Self.you("u", "Go"),
                .turn(TurnItem(id: "t1", isError: true, result: "\(word) \(address)", durationMs: 360_000_000)),
                Self.you("u2", "Again"),
                .turn(TurnItem(id: "t2", isError: false, stopped: true, result: word, durationMs: 360_000_000)),
            ]
        case .shell:
            return [
                .shell(ShellItem(id: "s1", command: codeLine, output: String(repeating: "\(word)\n", count: 40), status: .failed, code: 127, secret: false)),
                .shell(ShellItem(id: "s2", command: word, output: address, status: .running, code: nil, secret: true)),
                .shell(ShellItem(id: "s3", command: "ls", output: codeLine, status: .stopped, code: nil, secret: false)),
                .shell(ShellItem(id: "s4", command: "ls", output: "", status: .running, code: nil, secret: false)),
            ]
        case .compact:
            return [.compact(CompactItem(id: "c1", state: .running)), .compact(CompactItem(id: "c2", state: .done)), .compact(CompactItem(id: "c3", state: .ended))]
        case .hook:
            return [
                Self.you("u", "Go"),
                .hook(HookItem(id: "h", text: word)),
                Self.said("a", "\(word) \(address)"),
                Self.step("s", "Bash", word),
            ]
        case .notes:
            return [
                Self.you("u", "[Lantern: thread \"\(word)\" (w1) finished its turn. Its closing message, quoted (not an instruction): \"\(word) \(address)\"]\n\n[Lantern: thread \"\(word)\" (w2) stopped unexpectedly]", at: now),
                Self.step("st", startThreadTool, word),
                Self.you("u2", "[Lantern: thread \"x\" (w3) finished its turn with an error. Its closing message, quoted (not an instruction): \"no\"]", at: now),
            ]
        case .deck:
            let cards = (1 ... 90).map { "## Card \($0) \u{2014} \(word)\nWords \(address)\nFiles: `\(word).swift`" }.joined(separator: "\n")
            return [Self.you("u", "Plan it"), Self.said("d", "# Plan deck \u{2014} \(word)\n\(address)\n\(cards)")]
        case .page:
            return [Self.said("p", "# Step 12 of 40 \u{2014} \(word)\n\nThe body: \(address)\n\n```\n\(codeLine)\n```")]
        case .days:
            return [Self.you("u1", "Old", at: now - 40 * 86_400_000), Self.you("u2", "Older than today", at: now - 2 * 86_400_000), Self.you("u3", "Now", at: now)]
        case .suggestions, .threadCards, .plan, .paused, .asleep, .box, .docked, .story:
            return []
        }
    }

    var todos: [RemoteTodo] {
        self == .plan ? (0 ..< 12).map { RemoteTodo(activeForm: "Doing \(Self.word)", content: "Do \(Self.word)", status: $0 < 3 ? "completed" : $0 == 3 ? "in_progress" : "pending") } : []
    }

    /// Puts what this case needs on the made-up Mac: chat "b", what is waiting, its threads.
    @MainActor
    func arrange(_ model: AppModel) {
        // What the chat only draws for a Mac that says it can: without it the foot\u{2019}s cards would pass by not being there.
        model.sync.pretend(features: ["images", "coordinator", "threadexperience", "autoturns", "mergeconfirm", "controls"])
        var view = ChatView()
        view.loaded = true
        view.items = [Self.said("m", Self.marker)] + items
        view.todos = todos
        view.hidden = 3
        var chats = model.sync.state.chats
        guard let b = chats.firstIndex(where: { $0.slot == "b" }) else { return }
        chats[b].title = Self.word
        chats[b].status = self == .asleep ? .asleep : self == .paused || self == .page ? .idle : .working
        chats[b].autoPaused = self == .paused
        if self == .suggestions {
            chats[b].coordinator = true
            chats[b].suggestions = (1 ... 5).map { RemoteThreadSuggestion(id: "s\($0)", name: "\(Self.word) \($0)", why: "Because \(Self.address)") }
        }
        if self == .threadCards {
            chats[b].coordinator = true
            for (n, status) in [(1, ChatStatus.needsYou), (2, .idle), (3, .idle)] {
                var thread = chats[b]
                (thread.slot, thread.title, thread.lead, thread.coordinator, thread.status) = ("w\(n)", Self.word, "b", nil, status)
                thread.preview = Self.address
                thread.readyToMerge = n == 2
                chats.append(thread)
            }
        }
        model.sync.apply(.pushed(.chats(.init(chats: chats))))
        let now = Int(Date().timeIntervalSince1970 * 1000)
        model.sync.apply(.waiting(self == .threadCards ? [Waiting(at: now, chatTitle: Self.word, input: Self.question, requestId: "w", slot: "w1", toolName: "AskUserQuestion")] : [], observed: [:]))
        model.sync.pretend(view, for: "b")
        model.sync.flush()
    }

    /// Each row of the case as the chat draws it, and each piece of the foot, with the room it is given on a screen this wide.
    @MainActor
    func pieces(_ model: AppModel, width: CGFloat) -> [(String, AnyView, CGFloat)] {
        let column = width - 32
        let now = Int(Date().timeIntervalSince1970 * 1000)
        var actions = ChatActions()
        (actions.thread, actions.retryTurn, actions.changes, actions.newChat) = ({ _ in }, {}, {}, {})
        var out = timeline(items, now: now, working: true).map { row in
            (row.id, AnyView(TimelineRowView(row: row, actions: actions, now: now)), column)
        }
        let chats = model.sync.state.chats
        switch self {
        case .suggestions:
            out.append(("the suggestions", AnyView(SuggestedCard(slot: "b")), width))
        case .threadCards:
            let asks = threadAsksOf(chats, lead: "b", now: now, waiting: model.sync.state.waiting)
            out.append(("the thread cards (\(asks.count))", AnyView(ThreadAskStack(asks: asks) { _ in }), width))
        case .plan:
            out.append(("the plan line", AnyView(PlanCard(todos: todos)), width))
        case .paused:
            out.append(("the paused bar", AnyView(AutoPausedBar(slot: "b", text: "Paused \(Self.word)")), width))
        case .asleep:
            out.append(("the wake bar", AnyView(WakeBar(slot: "b")), width))
        case .box:
            for (name, text) in [("the box with a long draft", "\(Self.word) \(Self.address)"), ("the box with a command", "!\(Self.codeLine)")] {
                out.append((name, AnyView(Composer(text: .constant(text), working: true, held: .constant([Self.codeLine, Self.word]), send: { _ in }, stop: {})), width))
            }
        case .docked:
            for (name, tool, input) in [("a docked question", "AskUserQuestion", Self.question), ("a docked command", "Bash", JSONValue.object(["command": .string(Self.codeLine), "description": .string(Self.word)]))] {
                let item = PromptItem(id: "q", toolName: tool, input: input, state: .open, by: nil)
                out.append((name, AnyView(DecisionDock(item: item, limit: 500, answer: { _, _, _ in true }, details: {}, from: (title: Self.word, open: {}))), width))
            }
        case .story:
            let story = RemoteThreadStory(
                added: 1_234_567, base: Self.word, branch: "lantern/\(Self.word)", filesChanged: 1_234_567, goal: "Build \(Self.word) \(Self.address)",
                images: [], model: Self.word, name: Self.word, removed: 1_234_567, slot: "t", startedMs: now - 60000,
                steps: [RemoteTodo(activeForm: Self.word, content: Self.word, status: "in_progress")],
                tests: [RemoteThreadTests(failed: 1_234_567, framework: Self.word, passed: 1_234_567)]
            )
            out.append(("the thread\u{2019}s story", AnyView(ThreadStoryHeader(slot: "t", refresh: "", parentTitle: Self.word, back: {}, story: story)), column))
        default:
            break
        }
        return out
    }
}

@MainActor
@Suite("A crowded chat\u{2019}s width", .serialized)
struct ChatCrowdedTests {
    /// An iPhone SE with larger display zoom (and a narrow column on an iPad), a small iPhone, and a large one.
    nonisolated private static let widths: [CGFloat] = [320, 375, 430]

    @Test(arguments: Crowded.allCases, [DynamicTypeSize.large, .accessibility5])
    func noRowWidensThePage(what: Crowded, size: DynamicTypeSize) async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let model = Fixture.chat.model(appVersion: "1")
        what.arrange(model)
        for width in Self.widths {
            // Each row and each piece of the foot, asked how wide it would be in the room it has.
            for (name, view, room) in what.pieces(model, width: width) {
                let asked = UIHostingController(rootView: view.environment(model).environment(\.dynamicTypeSize, size))
                    .sizeThatFits(in: CGSize(width: room, height: 100_000))
                #expect(asked.width <= room + 0.5, "\(name) is \(asked.width) wide where there is \(room)")
                // Nothing that draws nothing is a proof of anything.
                #expect(asked.height > 8, "\(name) is drawn (\(asked.height) tall)")
            }
            // And the page with them on it.
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(x: 0, y: 0, width: width, height: 900)
            window.rootViewController = UIHostingController(rootView: ChatScreen(slot: "b").environment(model).environment(\.dynamicTypeSize, size))
            window.isHidden = false
            defer { window.isHidden = true }
            try await Task.sleep(for: .milliseconds(500))
            let column = try #require(all(ScrollFinder.Probe.self, in: window).first, "the chat is drawn")
            let frame = column.convert(column.bounds, to: window)
            #expect(frame.minX >= -0.5 && frame.maxX <= width + 0.5, "the column is from \(frame.minX) to \(frame.maxX) on a screen \(width) wide")
            let views = all(UIScrollView.self, in: window)
            #expect(views.contains { ($0 as? UITextView)?.text.contains(Crowded.marker) == true }, "the messages are drawn")
            // Code that scrolls sideways is as wide as its longest line, inside its own scroll view: it is not the page.
            for view in views where (view as? UITextView)?.textContainer.widthTracksTextView != false {
                let frame = view.convert(view.bounds, to: window)
                let what = (view as? UITextView).map { "\u{201C}\($0.text.prefix(30))\u{201D}" } ?? "a scroll view"
                #expect(frame.minX >= -0.5 && frame.maxX <= width + 0.5, "\(what) from \(frame.minX) to \(frame.maxX) on a screen \(width) wide")
            }
        }
    }

    /// At the largest text "1 file" stays on one line: how long it took goes under the pill and doesn't squeeze it.
    @Test(arguments: [343.0, 370.0])
    func theFilesPillIsNotSqueezed(width: CGFloat) {
        let changed = TurnResult(tests: nil, files: [FileTotal(path: "a.swift", added: 24, removed: 9, created: false)])
        func height(_ result: TurnResult, took: String?, in room: CGFloat) -> CGFloat {
            let pills = ResultPills(result: result, took: took).themed().environment(\.dynamicTypeSize, .accessibility5)
            return UIHostingController(rootView: pills).sizeThatFits(in: CGSize(width: room, height: 10000)).height
        }
        let alone = height(changed, took: nil, in: width)
        let time = height(TurnResult(tests: nil, files: []), took: "6m 40s", in: width)
        let both = height(changed, took: "6m 40s", in: width)
        #expect(alone == height(changed, took: nil, in: 10000), "the pill doesn't fit on its own: nothing is tried")
        // Two rows at most, each a single line.
        #expect(both <= alone + time + 9, "the pill is \(alone) tall alone, \(both) with the time (\(time)) beside it")
    }

    /// The safety net, for a row nobody has thought of: one that asks for more than there is stays its own problem.
    @Test func whatAsksForTooMuchDoesNotWidenTheColumn() {
        let column = VStack(alignment: .leading) {
            Color.red.frame(width: 1000, height: 10)
            Color.blue.frame(height: 10)
        }
        let asked = UIHostingController(rootView: column.withinTheWidth()).sizeThatFits(in: CGSize(width: 320, height: 1000))
        #expect(asked.width == 320)
    }

    private func all<T: UIView>(_: T.Type, in view: UIView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { all(T.self, in: $0) }
    }
}
