#if DEBUG
    import Foundation
    import LanternLink
    import LanternProtocol
    import LanternStore
    import LanternSync
    import LanternView

    /// A made-up Mac for screenshots and previews: launch with `-fixture home` (or empty, pair, offline). Nothing is dialled and
    /// nothing is kept: the phone's own marks live in memory.
    enum Fixture: String {
        case home, empty, pair, offline, chat, diff, settings, review, approval

        /// The chat a fixture opens on, when it opens on one.
        static var openSlot: String? { [.chat, .diff, .settings, .approval].contains(requested) ? "b" : nil }

        /// The decision Home's Review opens on in the review fixture: the oldest waiting.
        /// `-at p2` opens on another one, for its screenshot.
        static var firstDecision: DecideRequest {
            let args = ProcessInfo.processInfo.arguments
            let at = args.firstIndex(of: "-at").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } ?? "p1"
            return DecideRequest(slot: ["p2": "c"][at] ?? "a", requestId: at, queue: true)
        }

        /// What the made-up Mac lets a phone choose.
        static let controls = Controls(
            accounts: [RemoteAccount(id: "work", name: "Work")], allowAuto: true,
            presets: [RemotePreset(id: "default", name: "Standard", summary: "One model for everything"), RemotePreset(id: "max", name: "Max", summary: "Opus 5.5 · Fable advisor · Sonnet subagents")],
            providers: [RemoteProvider(auto: true, id: "claude", name: "Claude", presets: true), RemoteProvider(auto: false, id: "codex", name: "Codex", presets: false)]
        )

        /// What the made-up chat's provider can do.
        static let configuration = ConversationConfiguration(
            capabilities: Capabilities(canLeadTeam: true, modelSwitchable: true, phoneApprovals: true, reportsCostUsd: true, supportsAdvisor: true, supportsAutoMode: true,
                                       supportsClear: true, supportsCompact: true, supportsEffort: true, supportsImages: true, supportsLanternTools: true, supportsSkills: true),
            effort: "high", effortLevels: ["low", "medium", "high", "xhigh", "max"], model: "claude-opus-5-5",
            models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"], provider: "claude"
        )

        /// A file's change for the made-up chat's diff sheet.
        static let sampleDiff = """
        --- a/apple/Lantern/Home/HomeView.swift
        +++ b/apple/Lantern/Home/HomeView.swift
        @@ -38,9 +38,12 @@ struct HomeView: View {
                     .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 10, trailing: 16))
                 }
        -        ForEach(sections(shown)) { section in
        -            Section(section.label) {
        +        switch model.home.grouping {
        +        case .recent:
        +            ForEach(sections(shown)) { section in
        +                Section {
                             ForEach(section.rows) { rowView($0, now: now) }
                         }
        +            }
        +        case .project:
        +            ForEach(groups(shown)) { group in
                 }
        """

        static var requested: Fixture? {
            let args = ProcessInfo.processInfo.arguments
            guard let i = args.firstIndex(of: "-fixture"), i + 1 < args.count else { return nil }
            return Fixture(rawValue: args[i + 1])
        }

        @MainActor
        func model(appVersion: String) -> AppModel {
            let m = AppModel(transport: Nowhere(), store: Kept(), secrets: Memory(), deviceName: "Preview", appVersion: appVersion)
            let welcome = Welcome(appVersion: "0.1.170", epoch: 1, features: ["images", "controls", "newchatstart", "conversation", "close", "workflow", "switchbusy", "accounts"], macName: "Aly's MacBook Pro", protocol: 1)
            switch self {
            case .pair:
                m.pretend(.unpaired)
            case .empty:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                m.sync.apply(.welcome(epoch: 1))
                m.sync.apply(.pushed(.chats(.init(chats: []))))
                m.sync.apply(.waiting([], observed: [:]))
            case .offline:
                m.pretend(.offline(reason: "Your Mac didn't answer.", retryIn: .seconds(8)))
                fill(m)
            case .home, .review:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
            case .chat, .diff, .settings, .approval:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.sync.flush()
                m.sync.pretend(chatView(), for: "b")
            }
            m.sync.flush()
            return m
        }

        @MainActor
        private func fill(_ m: AppModel) {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            let min = 60000
            func chat(_ slot: String, _ title: String, _ project: String, _ status: ChatStatus, ago: Int, color: String? = nil, preview: String? = nil) -> RemoteChat {
                RemoteChat(activeAt: now - ago, lastSeq: 10, permissions: .auto, preset: "max", preview: preview, project: project, projectColor: color, slot: slot, status: status,
                           title: title, workflow: .chat)
            }
            let chats = [
                chat("a", "Phone reconnect after sleep", "lantern", .needsYou, ago: 2 * min, color: "#e0a100", preview: "Run npm test in mobile/?"),
                chat("b", "Native app: chats list", "lantern", .working, ago: 14 * min, color: "#e0a100", preview: "Writing HomeView.swift"),
                chat("c", "Meal plan sync", "fuelfox", .working, ago: 3 * min, color: "#2f9e6e", preview: "Running the migration tests"),
                chat("d", "Release 0.1.170", "lantern", .idle, ago: 35 * min, color: "#e0a100", preview: "Published the draft. Ready to install."),
                chat("e", "Weight chart polish", "fuelfox", .idle, ago: 26 * 60 * min, color: "#2f9e6e", preview: "The chart now eases between weeks."),
                chat("f", "Storage audit", "network-monitor", .asleep, ago: 4 * 24 * 60 * min, color: "#5b5bd6", preview: "Cleared 38 GB of build output."),
                chat("g", "Form field truncation", "ios-app", .idle, ago: 9 * 24 * 60 * min, preview: "The description wraps now."),
            ]
            m.sync.apply(.welcome(epoch: 1))
            m.sync.apply(.pushed(.chats(.init(chats: chats))))
            let waiting = [
                Waiting(at: now - 2 * min, chatTitle: "Phone reconnect after sleep", input: .object(["command": .string("npm test -- --runInBand mobile/src/net"), "description": .string("Run the phone's network tests")]), requestId: "p1", slot: "a", toolName: "Bash"),
                Waiting(at: now - min, chatTitle: "Meal plan sync", input: .object([
                    "file_path": .string("/Users/aly/dev/fuelfox/Sources/Plans/PlanSync.swift"),
                    "old_string": .string("    let retries = 3\n    let delay: Duration = .seconds(2)"),
                    "new_string": .string("    let retries = 5\n    let delay: Duration = .seconds(1)\n    let backoff = 2.0"),
                ]), requestId: "p2", slot: "c", toolName: "Edit"),
                Waiting(at: now - min / 2, chatTitle: "Phone reconnect after sleep", input: .object(["questions": .array([.object([
                    "question": .string("Which way should the phone reconnect after sleep?"),
                    "header": .string("Reconnect"),
                    "multiSelect": .bool(false),
                    "options": .array([
                        .object(["label": .string("At once"), "description": .string("Dial the Mac as soon as the app wakes")]),
                        .object(["label": .string("On first look"), "description": .string("Wait until a screen needs the Mac")]),
                    ]),
                ])])]), requestId: "p3", slot: "a", toolName: "AskUserQuestion"),
            ]
            m.sync.apply(.waiting(waiting, observed: [:]))
            m.pins.set("d", pinned: true)
            m.seen.markSeen("e", at: now)
        }
    }

    /// A chat in the middle of its work: a finished turn with its summary, a page, then a turn still going that waits on an approval.
    @MainActor
    private func chatView() -> ChatView {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let min = 60000
        func step(_ id: String, _ name: String, _ summary: String = "", edits: [FileEdit] = [], tests: StepTests? = nil, done: Bool = true) -> Item {
            var s = StepItem(id: id, name: name, summary: summary)
            s.done = done
            s.edits = edits
            s.tests = tests
            return .step(s)
        }
        func said(_ id: String, _ text: String, streaming: Bool = false) -> Item {
            .assistant(AssistantItem(id: id, text: text, streaming: streaming))
        }
        func you(_ id: String, _ text: String, at: Int) -> Item {
            .user(UserItem(id: id, text: text, at: at, sentBy: nil))
        }
        var v = ChatView()
        v.loaded = true
        v.items = [
            you("u1", "Build the chats list for the native app. Grouping goes in Home's settings menu, not on the page.", at: now - 40 * min),
            said("a0", "I'll start with the list logic in `LanternView`, then the SwiftUI screen."),
            step("s1", "Read", "Home.swift"), step("s2", "Read", "home.ts"), step("s3", "Grep", "sections"),
            said("n1", "The RN app sorts pinned first, then working."),
            step("s4", "Edit", edits: [FileEdit(path: "apple/Lantern/Home/HomeView.swift", created: true, added: 214, removed: 0)]),
            step("s5", "Bash", "swift test", tests: StepTests(passed: 243, failed: 0, skipped: 0)),
            said("a1", """
            Home is in. Here is what changed:

            - **HomeView** lists chats as *Pinned*, *Working* and *Earlier*, or by project.
            - Grouping lives in the `⋯` menu, so the page has no sort control.
            - Swipe a row to pin it or mark it unread.

            ```swift HomeView.swift:41
            switch model.home.grouping {
            case .recent: sections(shown)
            case .project: groups(shown)
            }
            ```
            """),
            .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 312_000)),
            you("u2", "Looks good. Now the chat screen, step by step.", at: now - 6 * min),
            said("a2", "# Step 1 of 3 — The rows\n\nEach item becomes a row: messages, a quiet line for each run of steps, and cards for summaries and pages."),
            step("s6", "Read", "timeline.ts"),
            step("s7", "Bash", "npm test -- mobile", done: false),
            Fixture.requested == .approval
                ? .prompt(PromptItem(id: "q1", toolName: approvalTool, input: .object(["action": .string("Push feat/native-ios and open a pull request"), "details": .string("12 commits: the native app's shell, chat and deciding.")]), state: .open, by: nil))
                : .prompt(PromptItem(id: "q1", toolName: "Bash", input: .object(["command": .string("npm test -- mobile"), "description": .string("Run the phone's tests")]), state: .open, by: nil)),
        ]
        return v
    }

    /// A transport that never reaches anything.
    private struct Nowhere: Transport {
        func open(host _: String, port _: Int, within _: Duration) async throws -> any Link {
            throw TransportError.unreachable("Nothing here.")
        }
    }

    private final class Kept: MacStore {
        func load() async throws -> PairedMac? { nil }
        func save(_: PairedMac) async throws {}
        func forget() async throws {}
    }

    private final class Memory: SecretStore {
        var values: [String: String] = [:]
        func get(_ key: String) throws -> String? { values[key] }
        func set(_ value: String, for key: String) throws { values[key] = value }
        func delete(_ key: String) throws { values[key] = nil }
    }
#endif
