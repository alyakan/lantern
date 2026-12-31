#if DEBUG
    import Foundation
    import LanternLink
    import LanternLive
    import LanternProtocol
    import LanternStore
    import LanternSync
    import LanternView
    import SwiftUI
    import UIKit

    /// A made-up Mac for screenshots and previews: launch with `-fixture home` (or empty, pair, offline). Nothing is dialled and
    /// nothing is kept: the phone's own marks live in memory.
    enum Fixture: String {
        case home, calm, byproject, empty, pair, offline, chat, diff, settings, review, approval, newchat, starting, changes, files, terminal, web, artifacts, usage, teamclose, live, work, notsent, ship, shiplive

        /// The chat a fixture opens on, when it opens on one.
        static var openSlot: String? {
            if requested == .starting { return startTag("s1") }
            // `-at asleep`: the chat the Mac let go to sleep, with its wake button.
            if requested == .chat, at == "asleep" { return "f" }
            // `-fixture settings -at asleep`: that chat's settings, while it is being woken for them.
            if requested == .settings, at == "asleep" { return "f" }
            // `-at thread`: a thread of chat "b", on top of it (`-at threads`: "b" with its Threads line).
            if requested == .chat, at == "thread" { return "t1" }
            // `-at thread-story`: thread "Chat rows" of chat "b", with its story header (`thread-merge`: "Home screen", its Ready to merge
            // sheet open; `thread-merged`: the same after the merge, offering to tidy up). `thread-merge-pictures` gives the sheet five
            // pictures, the last of which never loads; `thread-story-one` gives the header a single picture.
            if requested == .chat, at == "thread-story" || at == "thread-story-one" { return "t2" }
            if requested == .chat, at == "thread-merge" || at == "thread-merged" || at == "thread-merge-failed" || at == "thread-merge-pictures" { return "t3" }
            // `-at photos`: a quiet chat with two photos attached in its box.
            if requested == .chat, at == "photos" { return "a" }
            // `-at paste`: a chat with a long paste and a code block held above its box, and a long message of yours in it.
            if requested == .chat, at == "paste" { return "a" }
            // `-at codemsg`: messages of yours with code in them (words and a block, a block alone, a long line); `-at codelong`:
            // a long block (cut, with Show all) under a long stretch of words. `-at listmsg`: messages of yours with lists.
            if requested == .chat, at == "codemsg" || at == "codelong" || at == "listmsg" || at == "listdraft" { return "a" }
            // `-at pauses`: short messages with rests between them, the time over each that follows one.
            if requested == .chat, at == "pauses" { return "a" }
            // `-at quiet`: a quiet chat with nothing in its box (the microphone shows).
            if requested == .chat, at == "quiet" || at == "dropping" { return "a" }
            // `-at addcode` (`addcode-file`): the same quiet chat, with its Add code sheet open on Paste (From a file).
            if requested == .chat, at == "addcode" || at == "addcode-file" { return "a" }
            // `-at typing`: a quiet chat with a line typed in its box (Send shows); `-at draft3`: three lines typed.
            if requested == .chat, at == "typing" || at == "draft3" { return "a" }
            // `-at working`: a chat Claude works in, with nothing in its box (Stop shows).
            if requested == .chat, at == "working" { return "c" }
            // `-at working-typing`: the same chat with a line typed in its box (Send shows, to add to what Claude is doing).
            if requested == .chat, at == "working-typing" { return "c" }
            return [.chat, .diff, .settings, .approval, .changes, .files, .terminal, .artifacts].contains(requested) ? "b" : nil
        }

        /// The project a fixture opens on: `byproject` opens lantern's inbox.
        static var openProject: String? {
            requested == .byproject || requested == .teamclose || (requested == .ship && at == "row") ? "lantern" : nil
        }

        /// `-at threads-open`, `coordinator-…` and `threads-five…` open on the Threads page (`-tap` opens it after a moment).
        static var opensThreads: Bool {
            guard requested == .chat, let at else { return false }
            return at == "threads-open" || at.hasPrefix("coordinator-") || at.hasPrefix("threads-five") && !at.hasSuffix("-tap")
        }

        /// What `-at` names, if anything.
        static var at: String? {
            let args = ProcessInfo.processInfo.arguments
            return args.firstIndex(of: "-at").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
        }

        /// What the Mac would say of thread `slot`'s story (`-at thread-story`, `thread-merge`, `thread-merged`).
        /// What the Mac does about a suggested thread, for `-at coordinatorpress-…`: its list drops it (and has the new thread)
        /// before it replies. `-fail` refuses.
        @MainActor
        static func answerSuggestion(_ m: AppModel, _ slot: String, _ id: String, start: Bool) async throws {
            try await Task.sleep(for: .milliseconds(600))
            if at?.hasSuffix("-fail") == true { throw Refused() }
            var chats = m.sync.state.chats
            guard let i = chats.firstIndex(where: { $0.slot == slot }), let picked = chats[i].suggestions?.first(where: { $0.id == id }) else { return }
            chats[i].suggestions?.removeAll { $0.id == id }
            if start {
                var thread = chats[i]
                (thread.slot, thread.title, thread.lead, thread.coordinator, thread.suggestions) = ("new-\(id)", picked.name, slot, nil, nil)
                (thread.status, thread.preview) = (.working, "Starting")
                chats.append(thread)
            }
            m.sync.apply(.pushed(.chats(.init(chats: chats))))
            try await Task.sleep(for: .milliseconds(200))
        }

        struct Refused: LocalizedError {
            var errorDescription: String? { "No room for another thread. Close one first." }
        }

        static func story(_ slot: String) -> RemoteThreadStory {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            let ready = slot == "t3"
            let merged = at == "thread-merged"
            let files = [RemoteThreadFile(added: 118, path: "apple/Lantern/Home/HomeView.swift", removed: 12), RemoteThreadFile(added: 64, path: "apple/LanternKit/Sources/LanternView/Home.swift", removed: 3),
                         RemoteThreadFile(added: 41, path: "apple/LanternKit/Tests/LanternViewTests/HomeTests.swift", removed: 0)]
            let steps = ready
                ? [RemoteTodo(activeForm: "Writing the home screen", content: "Write the home screen", status: "completed"), RemoteTodo(activeForm: "Testing it", content: "Test it", status: "completed")]
                : [RemoteTodo(activeForm: "Writing the rows", content: "Write the rows", status: "completed"), RemoteTodo(activeForm: "Writing ChatRow.swift", content: "Write ChatRow.swift", status: "in_progress"),
                   RemoteTodo(activeForm: "Checking it on a small phone", content: "Check it on a small phone", status: "pending"), RemoteTodo(activeForm: "Writing the tests", content: "Write the tests", status: "pending")]
            // Lantern's own run: failed on this branch for `-at thread-merge-failed` (the phone asks "merge anyway?"), else it passed.
            let failed = at == "thread-merge-failed"
            let own = failed ? RemoteMergeTests(confirm: "failed", failed: 2, last: "failed", passed: 310, running: false, stale: false)
                             : RemoteMergeTests(last: "passed", passed: 312, running: false, stale: false)
            let merge = ready ? RemoteThreadMerge(commits: 3, files: files, into: "main", state: merged ? "merged" : "open",
                                                  summary: "Builds the home screen with the Saffron & Ink rows, and tests the grouping.", tests: own,
                                                  token: "a1b2c3d4e5f60718", uncommitted: 0,
                                                  verdict: "Reviewed: nothing serious. One small fix was made.") : nil
            var images = [RemoteThreadImage(id: "0a", name: "home.png"), RemoteThreadImage(id: "0b", name: "rows.png"), RemoteThreadImage(id: "0c", name: "small.png")]
            if at == "thread-story-one" { images = [images[0]] }
            if at == "thread-merge-pictures" { images += [RemoteThreadImage(id: "0d", name: "a-very-long-picture-name-of-the-settings-screen-on-the-smallest-phone.png"), RemoteThreadImage(id: "0x", name: "gone.png")] }
            return RemoteThreadStory(added: ready ? 223 : 96, base: "main", branch: ready ? "lantern/home-screen" : "lantern/chat-rows", filesChanged: ready ? 3 : 2,
                                     goal: ready ? "Build the home screen" : "Rebuild the chat rows in the Saffron & Ink style",
                                     images: images,
                                     merge: merge, model: "claude-sonnet-5-5", name: ready ? "Home screen" : "Chat rows", removed: ready ? 15 : 9, slot: slot,
                                     startedMs: now - 38 * 60000, steps: steps,
                                     tests: [RemoteThreadTests(failed: 0, framework: "swift", passed: 312), RemoteThreadTests(failed: ready ? 0 : 1, framework: "xcodebuild", passed: ready ? 18 : 17)],
                                     tidyBytes: merged ? 4_200_000_000 : nil)
        }

        /// A made-up picture a thread made: a coloured card with a few bars, as a screenshot is.
        static func sampleImage(_ id: String) -> UIImage {
            let colors: [String: UIColor] = ["0a": .systemOrange, "0b": .systemTeal, "0c": .systemIndigo, "0d": .systemPink]
            return UIGraphicsImageRenderer(size: CGSize(width: 390, height: 844)).image { ctx in
                (colors[id] ?? .systemGray).setFill()
                ctx.fill(CGRect(x: 0, y: 0, width: 390, height: 844))
                UIColor.white.withAlphaComponent(0.6).setFill()
                ctx.fill(CGRect(x: 30, y: 120, width: 330, height: 56))
                ctx.fill(CGRect(x: 30, y: 200, width: 330, height: 56))
                ctx.fill(CGRect(x: 30, y: 280, width: 200, height: 56))
            }
        }

        static var updateOpen: Bool { at == "coordinatorupdate-open" || at == "coordinatorupdate-widget-open" }

        /// A made-up photo, drawn and made small the way a picked one is.
        static func samplePhoto(_ color: UIColor) -> PickedImage? {
            let image = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 900)).image { ctx in
                color.setFill()
                ctx.fill(CGRect(x: 0, y: 0, width: 600, height: 900))
                UIColor.white.withAlphaComponent(0.5).setFill()
                ctx.fill(CGRect(x: 60, y: 120, width: 480, height: 80))
                ctx.fill(CGRect(x: 60, y: 240, width: 300, height: 40))
            }
            return preparePhoto(image)
        }

        /// A chat with `count` made-up photos you sent, and a question waiting, which docks where the box is (`-at sent-photos`
        /// shows four). A row wider than the screen takes the whole page with it, the docked question too.
        static func sentPhotos(_ count: Int) -> ChatView {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            let colors: [UIColor] = [.systemOrange, .systemTeal, .systemIndigo, .systemGreen]
            var mine = UserItem(id: "u1", text: "Which of these should the header use?", at: now - 60000, sentBy: nil)
            mine.thumbs = (0 ..< count).compactMap { samplePhoto(colors[$0 % colors.count])?.uri }
            mine.images = mine.thumbs.count
            func option(_ label: String, _ description: String) -> JSONValue {
                .object(["label": .string(label), "description": .string(description)])
            }
            var view = ChatView()
            view.loaded = true
            view.items = [
                .assistant(AssistantItem(id: "a0", text: "Send me the screens and I will compare them with the design.", streaming: false)),
                .user(mine),
                .assistant(AssistantItem(id: "a1", text: "I have looked at all of them, and they differ in the header.", streaming: false)),
                .prompt(PromptItem(id: "q1", toolName: "AskUserQuestion", input: .object(["questions": .array([.object([
                    "question": .string("Which header should the chat screen use?"), "header": .string("Header"), "multiSelect": .bool(false),
                    "options": .array([
                        option("The large title", "The chat's name on its own line, with the project under it."),
                        option("The compact one", "Name and project on one line, so more of the chat shows."),
                        option("Neither yet", "Keep what is there and look again after the release."),
                    ]),
                ])])]), state: .open, by: nil)),
            ]
            return view
        }

        /// A long paste of your own: the whole log, which the chat draws as a card that opens all of it.
        static let samplePaste = """
        Here is the whole log from this morning, so you can see what the phone did while I was away:

        09:02:11  link up (Bonjour, lantern.local)
        09:02:14  chats list: 7 chats, epoch 41
        09:07:52  screen locked
        09:07:53  socket closed by iOS
        10:41:20  screen unlocked
        10:41:21  dialing lantern.local…
        10:41:22  link up again, epoch 42
        10:41:23  catching up: 3 events missed
        10:41:24  replays: startAdded(s9), pushed(chats), waiting(p1)

        Nothing was lost. The draft stayed in the box the whole time, and the photos went with it.
        """

        /// A fenced code block held above the box (Add code made it), drawn as a code card.
        static let sampleCode = """
        ```swift
        func reconnect() async throws -> Link {
            let socket = try await dial(host)
            socket.keepAlive = true
            return socket
        }
        ```
        """

        /// A reply with diagrams in it, as Claude writes them.
        static let sampleDiagrams = """
        The phone never dials the Mac directly from outside: it finds it on Wi-Fi, or through Tailscale.

        ```mermaid
        flowchart LR
          Phone[Phone app] -->|Bonjour| Wifi{Same Wi-Fi?}
          Wifi -->|yes| Mac[Lantern on the Mac]
          Wifi -->|no| Tail[Tailscale]
          Tail --> Mac
          Mac --> Claude[claude CLI]
        ```

        Every message is sealed with Noise before it leaves:

        ```mermaid
        sequenceDiagram
          participant P as Phone
          participant M as Mac
          P->>M: hello (Noise XX)
          M-->>P: keys
          P->>M: open chat b
          M-->>P: items so far
          Note over P,M: Then each new item as it comes
        ```
        """

        /// A Plan deck as Claude deals one in Cards.
        static let samplePlanDeck = """
        # Plan deck — Retries with backoff for fetchJson
        Four steps, smallest first. Each card says what changes and how it's checked.
        ## Card 1 — A retry helper with a ceiling
        `withRetry(fn, { tries: 4 })` runs `fn` and tries again on a network error, up to four times.
        Files: `src/net/retry.ts`
        ### Why
        A helper keeps the loop out of fetchJson, so it can be tested with a fake `fn` and no network.
        ## Card 2 — Back off and add jitter
        Wait 200 ms, then double each time, capped at 3 s.
        Files: `src/net/retry.ts:18`
        ```ts
        const delay = Math.min(200 * 2 ** attempt, 3000);
        ```
        ### Why
        Doubling gives a flaky upstream room to recover; the cap keeps a user from waiting more than a few seconds.
        ## Card 3 — Only retry what can succeed
        Retry on network errors, 429 and 5xx. Never on other 4xx: asking again won't change the answer.
        Files: `src/net/fetchJson.ts:40`
        ## Check 1 — A request gets a 404. What does fetchJson do?
        A. Retries it four times
        B. Fails at once with the 404 (right)
        C. Retries once, then fails
        ### Why
        A 404 is an answer, not a failure: retrying only delays the error.
        ## Card 4 — Tests with a fake clock
        Vitest fake timers drive the delays, so the tests run in milliseconds.
        Files: `src/net/retry.test.ts`
        """

        /// The projects the made-up Mac lets a chat start in.
        static let projects = [RemoteProject(id: "/Users/aly/dev/lantern", name: "lantern"), RemoteProject(id: "/Users/aly/dev/fuelfox", name: "fuelfox"),
                               RemoteProject(id: "/Users/aly/dev/network-monitor", name: "network-monitor"), RemoteProject(id: "/Users/aly/dev/ios-app", name: "ios-app")]

        /// The decision Home's Review opens on in the review fixture: the oldest waiting.
        /// `-at p2` opens on another one, for its screenshot.
        static var firstDecision: DecideRequest {
            let at = at ?? "p1"
            let id = at.hasPrefix("v1") ? "v1" : at
            return DecideRequest(slot: ["p2": "c", "v1": "b", "k1": "b"][id] ?? "a", requestId: id, queue: true)
        }

        /// The card Claude shows in `-fixture review -at v1` (waiting in the sheet) and `-fixture approval -at variations` (in the chat).
        static let variationsInput: JSONValue = .object([
            "title": .string("The chat list"),
            "variations": .array([
                .object(["label": .string("Grouped by project"), "note": .string("Chats sit under their project, with a saffron dot on the ones waiting for you. Easiest to scan when several projects are busy at once."), "width": .number(1170), "height": .number(2532)]),
                .object(["label": .string("Newest first"), "note": .string("One list, newest on top, with the project as a small tag on each row."), "width": .number(1170), "height": .number(2532)]),
                .object(["label": .string("Compact rows"), "width": .number(1170), "height": .number(2532)]),
            ]),
        ])

        /// The card Claude shows in `-fixture review -at k1`: Lantern's own animations, in plain words, with a picture of the app.
        static let knobsInput: JSONValue = {
            let knob = { (id: String, min: Double, max: Double, dflt: Double, value: Double) -> JSONValue in
                .object(["id": .string(id), "kind": .string("number"), "min": .number(min), "max": .number(max), "default": .number(dflt), "value": .number(value)])
            }
            let choice = { (label: String, values: [String: Double]) -> JSONValue in
                .object(["label": .string(label), "values": .object(values.mapValues { .number($0) })])
            }
            let ids = ["Open speed", "Open bounce", "Send speed", "Send bounce"]
            return .object([
                "title": .string("How the chat moves"), "app": .string("Lantern"), "preview": .bool(true),
                "instructions": .string("Tap Checklist at the top of a chat in the Simulator, then tap Send."),
                "tweaks": .array([
                    knob("Open speed", 0.15, 0.8, 0.35, 0.35), knob("Open bounce", 0, 0.5, 0.2, 0.2),
                    knob("Send speed", 0.1, 0.6, 0.25, 0.25), knob("Send bounce", 0, 0.4, 0.12, 0.12),
                ]),
                "hints": .object([
                    "Open speed": .string("How long the list takes to open."), "Open bounce": .string("How far it overshoots before it settles."),
                    "Send speed": .string("How long a message takes to fly off."), "Send bounce": .string("How much it wobbles on landing."),
                ]),
                "animations": .array([
                    .object(["name": .string("How the checklist opens"), "watch": .string("how the line grows into the list"), "knobs": .array([.string(ids[0]), .string(ids[1])]),
                             "choices": .array([choice("Snappier", ["Open speed": 0.2, "Open bounce": 0.1]), choice("Softer", ["Open speed": 0.55, "Open bounce": 0.35])])]),
                    .object(["name": .string("How a message flies off"), "watch": .string("how the bubble travels up from the box"), "knobs": .array([.string(ids[2]), .string(ids[3])]),
                             "choices": .array([choice("Snappier", ["Send speed": 0.15, "Send bounce": 0.05]), choice("Softer", ["Send speed": 0.4, "Send bounce": 0.3])])]),
                ]),
            ])
        }()

        /// A version's picture: a real SwiftUI readiness card, drawn into an image the way a simulator screenshot would arrive.
        @MainActor
        static func variationPicture(_ index: Int) -> UIImage? {
            // A whole phone screen at 3x, sent and read back as the Mac's JPEG-or-PNG would be (a decoded picture has scale 1).
            let renderer = ImageRenderer(content: SampleChats(style: index).frame(width: 390, height: 844))
            renderer.scale = 3
            guard let data = renderer.uiImage?.pngData() else { return nil }
            return UIImage(data: data)
        }

        /// `-at bare-models`: a Mac whose CLI names models by family alone ("Opus", "Opus (1M context)"), as older CLIs do.
        static var bareNames: Bool { at == "bare-models" }

        /// How each version's picture arrives. `-at v1-states`: the first is there, the second is still coming, the third failed.
        /// `v1-loading`: none arrive. `v1-failed`: the second fails. Otherwise all arrive.
        static func variationFetch(_ index: Int) async throws -> UIImage {
            let mode = at ?? ""
            let wait = { try await Task.sleep(for: .seconds(3600)) }
            if mode.hasPrefix("v1-loading") || (mode.hasPrefix("v1-states") && index == 1) {
                try await wait()
            }
            if (mode.hasPrefix("v1-failed") && index == 1) || (mode.hasPrefix("v1-states") && index == 2) {
                try await Task.sleep(for: .milliseconds(300))
                throw SyncError("Not connected to your Mac.")
            }
            guard let picture = variationPicture(index) else { throw SyncError("no picture") }
            return picture
        }

        /// `-at v1-viewer[-2]`: the viewer already open, on the first version or the second.
        static var viewerStart: Int { (at ?? "").hasSuffix("-2") ? 1 : 0 }

        /// What the made-up Mac lets a phone choose.
        static var controls = Controls(
            accounts: [RemoteAccount(id: "work", name: "Work")], allowAuto: true,
            models: [
                RemoteModels(models: bareNames ? [RemoteModel(effortLevels: ["low", "medium", "high", "xhigh", "max"], name: "Opus (1M context)", value: "claude-opus-5-6[1m]"),
                                                  RemoteModel(effortLevels: ["low", "medium", "high", "xhigh", "max"], name: "Opus", value: "claude-opus-5-6"),
                                                  RemoteModel(effortLevels: ["low", "medium", "high", "xhigh", "max"], name: "Opus", value: "claude-opus-5-5"),
                                                  RemoteModel(effortLevels: ["low", "medium", "high"], name: "Sonnet", value: "claude-sonnet-5-5")] : [RemoteModel(effortLevels: ["low", "medium", "high", "xhigh", "max"], name: "Opus 5.5", value: "claude-opus-5-5"),
                                      RemoteModel(effortLevels: ["low", "medium", "high"], name: "Sonnet 5.5", value: "claude-sonnet-5-5"),
                                      RemoteModel(effortLevels: [], name: "Haiku 5.5", value: "claude-haiku-5-5")], provider: "claude"),
                RemoteModels(models: [RemoteModel(effortLevels: ["low", "medium", "high"], name: "GPT-5", value: "gpt-5")], provider: "codex"),
            ],
            presets: [RemotePreset(id: "default", name: "Standard", summary: "One model for everything"), RemotePreset(id: "max", name: "Max", summary: "Opus 5.5 · Fable advisor · Sonnet subagents")],
            providers: [RemoteProvider(auto: true, id: "claude", name: "Claude", presets: true), RemoteProvider(auto: false, id: "codex", name: "Codex", presets: false)],
            runs: [RemoteProjectRun(folder: nil, model: "Opus 5.5", provider: "claude")]
        )

        /// New chat's choices, as many as a Mac in daily use lists: six agents, nine Claude models, three accounts, four presets.
        /// `-at …-few`: two agents and three models; `…-other`: a project that runs on Antigravity; `…-old`: an older Mac, with
        /// presets only.
        static var newChatControls: Controls {
            var made = controls
            let at = at ?? ""
            if at.hasSuffix("-old") { return Controls(allowAuto: true, presets: controls.presets) }
            if at.hasSuffix("-few") { return made }
            let all = ["low", "medium", "high", "xhigh", "max"]
            made.accounts = [RemoteAccount(id: "work", name: "Work"), RemoteAccount(id: "personal", name: "Personal")]
            made.providers? += [("gemini", "Gemini"), ("antigravity", "Antigravity"), ("gateway:deepseek", "DeepSeek"), ("gateway:llama", "llama.cpp")]
                .map { RemoteProvider(auto: false, id: $0.0, name: $0.1, presets: false) }
            made.models = [
                RemoteModels(models: ["opus-5-6", "sonnet-5-6", "haiku-5-5", "fable-5-2", "opus-5-5", "sonnet-5-5", "opus-4-6", "opus-4-5", "sonnet-4-5"].map { id in
                    let words = id.split(separator: "-")
                    return RemoteModel(effortLevels: words[0] == "haiku" ? [] : all, name: "\(words[0].capitalized) \(words[1]).\(words[2])", value: "claude-\(id)")
                } + (at.hasSuffix("-long") ? [RemoteModel(effortLevels: all, name: "Opus 5.6 (1M context)", value: "claude-opus-5-6-1m")] : []), provider: "claude"),
                RemoteModels(models: ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"].map { RemoteModel(effortLevels: ["low", "medium", "high"], name: $0, value: $0) }, provider: "codex"),
                RemoteModels(models: ["gemini-4-neon", "gemini-4-argon", "gemini-4-hydrogen", "gemini-3.8-flash"].map { RemoteModel(effortLevels: [], name: $0, value: $0) }, provider: "antigravity"),
            ]
            made.presets += [RemotePreset(id: "balanced", name: "Balanced", summary: "Sonnet 5.6 · Opus advisor"), RemotePreset(id: "light", name: "Light", summary: "Haiku 5.5 for everything")]
            made.runs = at.contains("-other") ? [RemoteProjectRun(folder: nil, model: "gemini-4-neon", provider: "antigravity")]
                : [RemoteProjectRun(effort: "high", folder: nil, model: "Opus 5.6", provider: "claude")]
            return made
        }

        /// What the made-up chat's provider can do.
        static var configuration: ConversationConfiguration { ConversationConfiguration(
            capabilities: Capabilities(canLeadTeam: true, modelSwitchable: true, phoneApprovals: true, reportsCostUsd: true, supportsAdvisor: true, supportsAutoMode: true,
                                       supportsClear: true, supportsCompact: true, supportsEffort: true, supportsImages: true, supportsLanternTools: true, supportsSkills: true),
            effort: "high", effortLevels: ["low", "medium", "high", "xhigh", "max"], model: bareNames ? "claude-opus-5-6[1m]" : "claude-opus-5-5",
            models: (bareNames ? ["claude-opus-5-6[1m]", "claude-opus-5-6"] : []) + ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"], provider: "claude"
        ) }

        /// What the made-up Mac lists as changed, in each view.
        static func changes(_ scope: RemoteChangeScope) -> [RemoteChangedFile] {
            let root = "/Users/aly/dev/lantern/"
            let chat = [
                RemoteChangedFile(added: 214, created: true, deleted: false, path: root + "apple/Lantern/Home/HomeView.swift", removed: 0),
                RemoteChangedFile(added: 38, created: false, deleted: false, path: root + "apple/LanternKit/Sources/LanternView/Home.swift", removed: 12),
                RemoteChangedFile(added: 0, created: false, deleted: true, path: root + "mobile/src/screens/OldHome.tsx", removed: 96),
            ]
            switch scope {
            case .uncommitted: return [chat[1]]
            case .branch: return chat + [RemoteChangedFile(added: 61, created: false, deleted: false, path: root + "apple/project.yml", removed: 4)]
            default: return chat
            }
        }

        /// The made-up chat's files, and one of them.
        static let artifactItems: [Artifact] = {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            let min = 60000
            return [
                Artifact(name: "reconnect-flow.html", kind: .html, modified: now - 4 * min, size: 4200),
                Artifact(name: "maps/native-app-map.svg", kind: .svg, modified: now - 50 * min, size: 9100),
                Artifact(name: "release-notes.md", kind: .markdown, modified: now - 26 * 60 * min, size: 800),
                Artifact(name: "sync-states.mmd", kind: .mermaid, modified: now - 3 * 24 * 60 * min, size: 300),
            ]
        }()

        /// The artifact `-at page|notes|flow` opens. A big one, brought in pieces: `loading` stops halfway and waits, `loadfail`
        /// stops halfway with the Mac silent, `full` with no room left on the phone, `bigpage` arrives whole; `bignotes` and `bigflow` are long notes and a long diagram;
        /// `pictures` is a page with pictures beside it: one still on its way, and one that is gone.
        static var openArtifact: Artifact? {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            func big(_ name: String, _ kind: ArtifactKind) -> Artifact {
                Artifact(name: name, kind: kind, modified: now - 4 * 60000, size: artifactText(name).utf8.count)
            }
            return switch at {
            case "loading", "loadfail", "full", "bigpage": big("reports/quarterly-report.html", .html)
            case "bignotes": big("research-notes.md", .markdown)
            case "bigflow": big("every-state.mmd", .mermaid)
            case "pictures": big("screens/compare.html", .html)
            case "page": artifactItems[0]
            case "notes": artifactItems[2]
            case "flow": artifactItems[3]
            default: nil
            }
        }

        /// The made-up Mac's side of an artifact, in pieces as a real one sends it.
        static func artifactSource(_ name: String) -> ArtifactSource {
            let all = Array(artifactText(name).utf8), at = at
            return ArtifactSource(pieces: true, piece: { from, _ in
                if from >= all.count / 2 {
                    if at == "loading" { try await Task.sleep(for: .seconds(3600)) }
                    if at == "loadfail" { throw LinkError.noReply }
                    // As a write says it when the phone has no room (the download knows it by this).
                    if at == "full" { throw CocoaError(.fileWriteOutOfSpace) }
                }
                var end = min(from + 262_144, all.count)
                while end < all.count, all[end] & 0xC0 == 0x80 { end -= 1 }
                return RemoteArtifactPiece(next: end, text: String(decoding: all[from ..< end], as: UTF8.self), total: all.count, version: "fixture")
            }, whole: { "" })
        }

        /// The made-up Mac's pictures, drawn here: `slow.png` never arrives, `gone.png` is refused.
        static func pictureSource() -> PagePictureSource {
            PagePictureSource { name, from, _, _ in
                if name.hasSuffix("slow.png") { try await Task.sleep(for: .seconds(3600)) }
                guard let size = pictureSizes[String(name.dropFirst("screens/".count))] else { throw SyncError("That picture is gone.") }
                let data = drawnPicture(size, name)
                return RemoteArtifactPicture(data: data.dropFirst(from).base64EncodedString(), mediaType: "image/png", next: data.count, total: data.count, version: "fixture")
            }
        }

        private static let pictureSizes = ["before.png": CGSize(width: 780, height: 220), "after.png": CGSize(width: 780, height: 220), "slow.png": CGSize(width: 780, height: 220)]

        private static func drawnPicture(_ size: CGSize, _ name: String) -> Data {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
                (name.hasSuffix("after.png") ? UIColor.systemTeal : UIColor.systemIndigo).setFill()
                context.fill(CGRect(origin: .zero, size: size))
                UIColor.white.withAlphaComponent(0.85).setFill()
                for i in 0 ..< 3 { context.fill(CGRect(x: 40, y: 34 + i * 60, width: 700 - i * 140, height: 30)) }
            }
        }

        /// As the Mac writes a page with pictures: the room for each, then the words.
        private static let picturesPage: String = {
            let rules = ["before.png", "after.png", "slow.png"].map { name in
                let size = pictureSizes[name]!
                let image = "img[src=\"lantern-picture://p/screens/\(name)\"]"
                return ":where(\(image)){aspect-ratio:auto \(Int(size.width))/\(Int(size.height))}:where(\(image):not([width]):not([height])){width:\(Int(size.width))px;object-fit:contain}"
            }.joined()
            let figure = { (name: String, words: String) in "<p><b>\(words)</b></p><img src=\"lantern-picture://p/screens/\(name)\" alt=\"\(words)\">" }
            return "<style>\(rules)</style><h2>Before and after</h2>" + figure("before.png", "Before") + figure("after.png", "After") + figure("slow.png", "Still on its way")
                + "<p><b>Gone</b></p><img x-src=\"missing.png\" alt=\"The picture that was deleted\"><p>Words under the pictures.</p>"
        }()

        /// A long report: a table of made-up sales, about four megabytes of it.
        private static let bigReport: String = {
            let regions = ["North", "South", "East", "West", "Central"]
            var rows = ""
            for i in 1 ... 43000 {
                rows += "<tr><td>\(i)</td><td>\(regions[i % 5])</td><td>Order \(10000 + i)</td><td style=\"text-align:right\">\(40 + i * 37 % 960).00</td></tr>\n"
            }
            return "<h2>Quarterly report</h2><p style=\"color:var(--text-2)\">Every order of the quarter, newest last.</p><table><tr><th>#</th><th>Region</th><th>Order</th><th>Total</th></tr>\n\(rows)</table>"
        }()

        private static let bigNotes: String = (1 ... 900).map { i in
            "## Finding \(i)\n\nThe phone asks for a page **a piece at a time**, so messages and approvals go in between. This is note number \(i) of a long list.\n\n- What was tried\n- What it showed\n\n```sh\nlantern check --run \(i)\n```\n\n"
        }.joined()

        static func artifactText(_ name: String) -> String {
            switch name {
            case "screens/compare.html": picturesPage
            case "reports/quarterly-report.html": bigReport
            case "research-notes.md": bigNotes
            case "every-state.mmd": "flowchart TD\n" + (1 ... 12000).map { "  s\($0)[State \($0)] --> s\($0 + 1)\n" }.joined()
            case "reconnect-flow.html":
                """
                <h2>Reconnect after sleep</h2>
                <p style="color:var(--text-2)">What the phone does when it wakes, step by step.</p>
                <ol>
                <li><b>Wake</b>: the socket iOS closed is let go.</li>
                <li><b>Dial</b>: the Mac's last address first, then Tailscale.</li>
                <li><b>Resume</b>: each open chat follows on from its last event.</li>
                </ol>
                <table><tr><th>Step</th><th>Budget</th></tr><tr><td>Dial</td><td>2 s</td></tr><tr><td>Handshake</td><td>300 ms</td></tr><tr><td>Replay</td><td>1 s</td></tr></table>
                <p style="margin-top:16px;padding:10px 12px;border-radius:10px;background:var(--field);border:1px solid var(--line)">Scripts are off, and <a href="https://example.com">links</a> go nowhere.</p>
                """
            case "maps/native-app-map.svg":
                """
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 220" font-family="-apple-system" font-size="15" text-anchor="middle">
                <g fill="none" stroke="#8a8a90" stroke-width="2"><path d="M180 62V92M110 132V152M250 132V152"/></g>
                <g fill="#f5b70022" stroke="#f5b700" stroke-width="1.5"><rect x="110" y="22" width="140" height="40" rx="10"/><rect x="50" y="92" width="120" height="40" rx="10"/>
                <rect x="190" y="92" width="120" height="40" rx="10"/><rect x="50" y="152" width="120" height="40" rx="10"/><rect x="190" y="152" width="120" height="40" rx="10"/></g>
                <g fill="#f5b700"><text x="180" y="47">Lantern app</text><text x="110" y="117">Chats</text><text x="250" y="117">Work</text><text x="110" y="177">Sync</text><text x="250" y="177">Store</text></g>
                </svg>
                """
            case "release-notes.md":
                "# 0.1.170\n\n- **Run cards** wait on Home.\n- The terminal runs `!` commands after Face ID.\n- Artifacts open from a chat's ⋯ menu.\n"
            default:
                "flowchart TD\n  sleep[Asleep] --> wake[Wake]\n  wake --> dial{Mac answers?}\n  dial -- yes --> resume[Resume chats]\n  dial -- no --> offline[Offline banner]\n"
            }
        }

        static let fileList = ["apple/Lantern/Home/HomeView.swift", "apple/Lantern/Home/ChatRow.swift", "apple/LanternKit/Sources/LanternView/Home.swift", "mobile/src/screens/HomeScreen.tsx"]
        static let fileText = """
        import LanternView
        import SwiftUI

        /// One chat in the list, as a message app lists a conversation.
        struct ChatRow: View {
            let row: Row
            let now: Int
            @Environment(\\.theme) private var theme

            var body: some View {
                HStack(alignment: .center, spacing: 12) {
                    ProjectTile(initial: row.initial, color: row.projectColor, size: 42)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(row.title)
                            .font(.lantern(.body).weight(.semibold))
                            .lineLimit(1)
                    }
                }
                .padding(.vertical, 6)
            }
        }
        """

        /// A file's change for the made-up chat's diff sheet.
        /// A chat folder's files, for Add code's From a file.
        static let codeFiles = CodeFiles(
            find: { q in
                ["mobile/src/net/connection.ts", "apple/Lantern/RootView.swift", "apple/Lantern/Chat/Composer.swift", "src-tauri/src/remote/gateway.rs"]
                    .filter { $0.localizedCaseInsensitiveContains(q) }
            },
            read: { _ in
                (1 ... 60).map { n in n % 7 == 0 ? "" : n % 5 == 0 ? "    // step \(n): keep the link alive" : "    let value\(n) = compute(\(n))" }
                    .joined(separator: "\n")
            }
        )

        static let longWhy = """
        WHAT YOU GET
        - The native app's shell, chat and deciding
        - A calmer list, with what needs you on top

        CHECKED: every test passes, and the screens were looked at in light and dark.
        NOT TRIED: a real phone.

        A YES COVERS: pushing the branch and opening one pull request.
        """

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

        /// A chat with threads, closing with two threads that would lose work.
        static let closingTeam = Closing(slot: "t", title: "Number gate", team: .lead, busy: false)
        static let closeCheck = RemoteCloseCheck(agents: [
            RemoteAgentLoss(slot: "t1", uncommitted: 3, unmergedCommits: 0, worktree: true),
            RemoteAgentLoss(slot: "t2", uncommitted: 0, unmergedCommits: 2, worktree: true),
        ])

        /// Your work as the made-up Mac has it: something of each kind, a stack of three, and a release waiting.
        static var sampleWork: RemoteWork {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            let min = 60000
            func it(_ key: String, _ title: String, repo: String = "lantern", stage: String, tone: String, word: String, meta: String, at: Int? = nil,
                    number: Int? = nil, next: RemoteWorkNext? = nil, stack: RemoteWorkStack? = nil, fold: String? = nil, stepOnly: Bool = false,
                    branch: String? = nil, chat: RemoteWorkChat? = nil) -> RemoteWorkItem {
                RemoteWorkItem(at: at, branch: branch, chat: chat, fold: fold, key: key, meta: meta, next: next, number: number, repo: repo, sig: "s",
                               stack: stack, stage: stage, stepOnly: stepOnly, title: title, tone: tone,
                               url: number.map { "https://github.com/alyakan/\(repo)/pull/\($0)" }, word: word)
            }
            return RemoteWork(blind: [], issues: false, items: [
                it("pr-415", "Phone keeps its link after sleep", stage: "merge", tone: "you", word: "Approved", meta: "lantern · approved {ago}", at: now - 25 * min,
                   number: 415, next: RemoteWorkNext(button: "Merge…", what: "Merge", yours: true), branch: "fix/phone-link"),
                it("pr-412", "Native Work tab", stage: "checks", tone: "bad", word: "Checks failing", meta: "lantern · 2 of 9 failed {ago}", at: now - 8 * min,
                   number: 412, next: RemoteWorkNext(button: "Fix failing checks", what: "Fix failing checks on", yours: false), branch: "feat/native-work",
                   chat: RemoteWorkChat(slot: "b", title: "Native app: chats list")),
                it("pr-530", "Sync: a cursor per chat", stage: "review", tone: "wait", word: "In review", meta: "lantern · asked {ago}", at: now - 3 * 60 * min,
                   number: 530, stack: RemoteWorkStack(id: 530, of: 3, pos: 1), branch: "sync/cursor"),
                it("pr-531", "Sync: pages from the cursor", stage: "checks", tone: "bad", word: "Conflicts", meta: "lantern · behind main", number: 531,
                   next: RemoteWorkNext(button: "Rebase", what: "Rebase", yours: false), stack: RemoteWorkStack(id: 530, of: 3, on: 530, pos: 2), branch: "sync/pages"),
                it("pr-532", "Sync: drop the old replay", stage: "pr", tone: "wait", word: "Draft", meta: "lantern · opened {ago}", at: now - 50 * min, number: 532,
                   stack: RemoteWorkStack(id: 530, of: 3, on: 531, pos: 3), branch: "sync/replay"),
                it("pr-88", "Weekly chart starts on Monday", repo: "fuelfox", stage: "merge", tone: "you", word: "Not approved", meta: "fuelfox · checks passed",
                   number: 88, next: RemoteWorkNext(button: "Merge anyway…", warn: true, what: "Merge without review", yours: true)),
                it("pr-90", "Meal plan sync", repo: "fuelfox", stage: "review", tone: "wait", word: "In review", meta: "fuelfox · asked {ago}", at: now - 26 * 60 * min, number: 90),
                it("local-1", "Storage audit", repo: "network-monitor", stage: "local", tone: "local", word: "Not pushed", meta: "network-monitor · 3 commits",
                   next: RemoteWorkNext(button: "Push and open a PR", what: "Open a pull request for", yours: false)),
                it("pr-409", "Calm motion on the phone", stage: "release", tone: "ready", word: "Merged", meta: "lantern · merged {ago}", at: now - 5 * 60 * min, number: 409, fold: "ready"),
                it("pr-410", "Saffron segmented control", stage: "release", tone: "ready", word: "Merged", meta: "lantern · merged {ago}", at: now - 4 * 60 * min, number: 410, fold: "ready"),
                it("release-lantern", "Release lantern", stage: "release", tone: "ready", word: "Ready", meta: "lantern",
                   next: RemoteWorkNext(button: "Release…", what: "Release", yours: true), stepOnly: true),
                it("pr-401", "Live Activity in Saffron & Ink", stage: "release", tone: "done", word: "Released", meta: "lantern · 0.1.170", number: 401, fold: "done"),
                it("pr-86", "Body tab cards", repo: "fuelfox", stage: "release", tone: "done", word: "Released", meta: "fuelfox · 2.3", number: 86, fold: "done"),
            ], looked: true)
        }

        /// `-fixture ship -at ready|running|publish|failed|untrusted|busy|done`: what the Mac would say of the project's release.
        static func shipCard(_ at: String?) -> RemoteShip {
            let now = Int(Date().timeIntervalSince1970)
            let token = String(repeating: "ab12", count: 16)
            let bothSteps = [RemoteShipStep(command: "gh workflow run draft.yml", label: "Check the Mac draft"),
                             RemoteShipStep(command: "scripts/release/testflight.sh", label: "Upload to TestFlight"),
                             RemoteShipStep(command: "scripts/release/testflight-compliance.sh", label: "Answer the export question"),
                             RemoteShipStep(command: "git push origin build/143", label: "Tag the build")]
            let changes = [RemoteShipChange(kind: "feat", mac: true, phone: true, title: "feat: a phone can see a project's release card"),
                           RemoteShipChange(kind: "fix", mac: true, phone: false, title: "fix: the thread cap counts only working threads"),
                           RemoteShipChange(kind: "feat", mac: false, phone: true, title: "feat: mic and Send live inside the chat bar")]
            func card(state: String, run: RemoteShipRun? = nil, offers: [RemoteShipOffer] = [], draft: String = "ready", note: String? = nil,
                      busy: String? = nil, title: String = "Mac 0.1.191 + TestFlight 143") -> RemoteShip {
                RemoteShip(busy: busy, changes: changes, draft: draft, draftNote: draft == "ready" ? "The Mac draft for 0.1.191 is built and waiting." : "The Mac draft is still building.",
                           folder: "/Users/aly/dev/lantern", installed: "0.1.190", installedDev: false, moreChanges: false, needs: "both", nextBuild: 143,
                           nextVersion: "0.1.191", note: note, offers: offers, problems: [], published: "0.1.190", recommended: "both", run: run, state: state, title: title)
            }
            func run(_ states: [String], state: String = "running", error: String? = nil) -> RemoteShipRun {
                let labels = ["Check the Mac draft", "Upload to TestFlight", "Answer the export question", "Tag the build"]
                return RemoteShipRun(action: "ship", error: error, line: state == "running" ? "Uploading Lantern.ipa… 62%" : nil, started: now - 190, state: state,
                                     steps: zip(labels, states).enumerated().map { i, p in
                                         RemoteShipRunStep(error: p.1 == "failed" ? "App Store Connect said the build number is taken." : nil, label: p.0, secs: p.1 == "waiting" || p.1 == "skipped" ? 0 : 20 + i * 31, state: p.1)
                                     }, version: "0.1.191", which: "both")
            }
            let ship = [RemoteShipOffer(action: "ship", build: 143, steps: bothSteps, token: token, version: "0.1.191", which: "both"),
                        RemoteShipOffer(action: "ship", build: 143, steps: Array(bothSteps.prefix(1)), token: String(repeating: "cd34", count: 16), version: "0.1.191", which: "mac"),
                        RemoteShipOffer(action: "ship", build: 143, steps: Array(bothSteps.dropFirst().prefix(3)), token: String(repeating: "ef56", count: 16), version: "0.1.191", which: "phone")]
            switch at {
            case "running": return card(state: "running", run: run(["done", "running", "waiting", "waiting"]))
            case "failed": return card(state: "finished", run: run(["done", "failed", "skipped", "skipped"], state: "failed", error: "App Store Connect said the build number is taken."))
            case "done": return card(state: "finished", run: run(["done", "done", "done", "done"], state: "done"))
            case "untrusted": return card(state: "untrusted", draft: "none", note: "This project's release recipe changed. Look at it on your Mac and trust it there; a phone can't.")
            case "busy": return card(state: "ready", offers: ship, busy: "Another release holds the lock: lantern started it on your Mac four minutes ago.")
            case "publish", "link":
                // A finished ship, with the publish the Mac offers at the end of it (`link`: the same, for a lock-screen link to open).
                return card(state: "finished", run: run(["done", "done", "done", "done"], state: "done"),
                            offers: [RemoteShipOffer(action: "publish", steps: [RemoteShipStep(command: "node scripts/release/draft.mjs publish", label: "Publish the draft")], token: String(repeating: "9a8b", count: 16), version: "0.1.191")])
            default: return card(state: "ready", offers: ship)
            }
        }

        /// A release's lock-screen card, in the states it passes through (`-fixture shiplive`).
        static var shipProps: [(ShipProps, Bool)] {
            let now = Int(Date().timeIntervalSince1970) - 190
            return [
                (ShipProps(phase: "running", title: "Mac 0.1.191 + TestFlight 143", step: "Upload to TestFlight", done: 1, total: 4, since: now, publish: false), false),
                (ShipProps(phase: "ready", title: "Mac 0.1.191 is ready to publish", step: "TestFlight 143 is uploaded", done: 4, total: 4, since: now, publish: true), false),
                (ShipProps(phase: "failed", title: "Mac 0.1.191 + TestFlight 143", step: "Upload to TestFlight failed", done: 1, total: 4, since: now, publish: false), false),
                (ShipProps(phase: "published", title: "Mac 0.1.191 is published", step: "", done: 4, total: 4, since: now, publish: false), false),
                (ShipProps(phase: "running", title: "Mac 0.1.191 + TestFlight 143", step: "Upload to TestFlight", done: 1, total: 4, since: now, publish: false), true),
            ]
        }

        static var requested: Fixture? {
            let args = ProcessInfo.processInfo.arguments
            guard let i = args.firstIndex(of: "-fixture"), i + 1 < args.count else { return nil }
            return Fixture(rawValue: args[i + 1])
        }

        @MainActor
        func model(appVersion: String) -> AppModel {
            let m = AppModel(transport: Nowhere(), store: Kept(), secrets: Memory(), deviceName: "Preview", appVersion: appVersion)
            let welcome = Welcome(appVersion: "0.1.170", epoch: 1, features: ["images", "controls", "newchatstart", "newchatmodel", "conversation", "close", "workflow", "switchbusy", "accounts", "work", "coordinator", "autoturns", "threadexperience", "mergeconfirm"], macName: "Aly's MacBook Pro", protocol: 1)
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
            case .home, .review, .newchat, .teamclose, .live, .ship, .shiplive:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
            case .chat where Fixture.at == "typing" || Fixture.at == "draft3":
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.drafts.save("a", Fixture.at == "typing" ? "and release to TestFlight" : "Three things:\n1. Check the drafts store\n2. Fix the login form's email\n3. Find why CI failed last night")
            case .chat where Fixture.at == "working-typing":
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.drafts.save("c", "and release to TestFlight")
            // `-at listdraft`: a list left in the box from before.
            case .chat where Fixture.at == "listdraft":
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.drafts.save("a", "•\u{2004}milk\n•\u{2004}eggs")
            case .chat where Fixture.at == "photos":
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.drafts.save("a", "What's wrong with this screen?")
                m.drafts.setPhotos("a", [Self.samplePhoto(.systemOrange), Self.samplePhoto(.systemTeal)].compactMap { $0 })
            case .chat where Fixture.at == "pauses" || Fixture.at == "codemsg" || Fixture.at == "codelong" || Fixture.at == "listmsg":
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.sync.flush()
                m.sync.pretend(dated(chatView()), for: "a")
            case .chat where Fixture.at == "paste":
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.sync.flush()
                m.sync.pretend(dated(chatView()), for: "a")
                m.drafts.save("a", "And here is the fix I think:")
                m.drafts.setHeld("a", [Self.samplePaste, Self.sampleCode])
            case .byproject:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
            case .calm:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m, calm: true)
            case .starting:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                let now = Int(Date().timeIntervalSince1970 * 1000)
                m.sync.apply(.startAdded(ChatStart(id: "s1", project: "/Users/aly/dev/fuelfox", projectName: "fuelfox",
                                                   text: "In fuelfox, make the weekly chart start on Monday and keep the week's total under it.", at: now)))
                m.sync.apply(.startQueued(id: "s1", text: "And keep the old week view behind a setting."))
                if Fixture.at == "failed" { m.sync.apply(.startFailed(id: "s1", problem: "Your Mac didn't answer in time.")) }
            case .usage:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                let secs = Int(Date().timeIntervalSince1970)
                m.sync.apply(.pushed(.providerUsage(ServerMessage.ProviderUsagePayload(usage: [
                    ProviderUsage(provider: "codex", updatedAt: secs, windows: [UsageWindow(label: "5 hours", minutes: 300, resetsAt: secs + 4 * 3600, used: 0.18)]),
                    ProviderUsage(provider: "antigravity", updatedAt: secs, windows: []),
                ]))))
            case .web:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                let now = Int(Date().timeIntervalSince1970 * 1000)
                m.sync.apply(.webCards([
                    RemoteWebCard(answer: false, at: now - 4 * 60000, canvas: "https://claude.ai/artifact/9M5ydxb2", id: "w1",
                                  message: "Build the chats list from the canvas: the Saffron & Ink rows, the Starting section above them, and grouping in Home's ⋯ menu. Keep the row height at 64 points and the project tile at 42.",
                                  project: "/Users/aly/dev/lantern", projectName: "lantern", title: "Lantern design canvas"),
                    RemoteWebCard(answer: false, at: now - 12 * 60000, canvas: "", id: "w2",
                                  message: "Add a weekly total under the weight chart, and start the week on Monday.",
                                  title: "Work for a project"),
                ]))
            case .work:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.sync.apply(.work(Self.sampleWork))
            case .notsent:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m, calm: true)
                let now = Int(Date().timeIntervalSince1970 * 1000)
                m.sync.pretendNotSent([
                    Held(slot: "s4", text: "Keep the reconnect banner up until the first chat list arrives, and add a test for the sleep case.",
                         clientId: "m-1", epoch: 0, at: now - 7 * 60000, project: "lantern"),
                    Held(slot: "s9", text: "What's wrong with this screen?", clientId: "m-2", epoch: 0, at: now - 3 * 60000, project: "fuelfox", images: 2),
                ])
            case .chat, .diff, .settings, .approval, .changes, .files, .terminal, .artifacts:
                m.pretend(.connected(welcome: welcome, host: "192.168.1.20"))
                fill(m)
                m.sync.flush()
                m.sync.pretend(dated(chatView()), for: "b")
                // `-at coordinatorunloaded`: the chat didn't load, and has nothing to draw; `coordinatorunsent`: nothing but a message still to go.
                if Fixture.at == "coordinatorunloaded" || Fixture.at == "coordinatorunsent" {
                    var view = ChatView()
                    view.loadError = "The connection to your Mac closed."
                    if Fixture.at == "coordinatorunsent" {
                        var mine = UserItem(id: "local-1", text: "Did we ever fix the export that cuts off its last page?\n\nIt did it again this morning.", at: Int(Date().timeIntervalSince1970 * 1000), sentBy: nil)
                        mine.held = true
                        view.items = [.user(mine)]
                    }
                    m.sync.pretend(dated(view), for: "b")
                }
                // `-at coordinatorupdate`: the coordinator's updates as cards (`coordinatorupdate-open`: the last one then opens into its page).
                if Fixture.at?.hasPrefix("coordinatorupdate") == true { m.sync.pretend(dated(updatesView()), for: "b") }
                if Fixture.at == "thread" { m.sync.pretend(dated(chatView()), for: "t1") }
                if Fixture.at?.hasPrefix("threads-five") == true { for slot in ["w1", "d", "o1"] { m.sync.pretend(dated(threadView()), for: slot) } }
                if Fixture.at?.hasPrefix("thread-") == true {
                    m.sync.pretend(dated(threadView()), for: "t2")
                    m.sync.pretend(dated(threadView()), for: "t3")
                }
            }
            m.sync.flush()
            return m
        }

        @MainActor
        private func fill(_ m: AppModel, calm: Bool = false) {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            let min = 60000
            func chat(_ slot: String, _ title: String, _ project: String, _ status: ChatStatus, ago: Int, color: String? = nil, preview: String? = nil) -> RemoteChat {
                RemoteChat(activeAt: now - ago, lastSeq: 10, permissions: .auto, preset: "max", preview: preview, project: project, projectColor: color, slot: slot, status: status,
                           title: title, workflow: .chat)
            }
            // `-at threads` / `-at thread`: chat "b" started three threads.
            func thread(_ slot: String, _ title: String, _ status: ChatStatus, ago: Int, preview: String? = nil) -> RemoteChat {
                var c = chat(slot, title, "lantern", status, ago: ago, color: "#e0a100", preview: preview)
                c.lead = "b"
                return c
            }
            // `-at coordinator`: chat "b" is the project's coordinator, with three threads (one working, one ready to merge, one
            // resolved) and two suggestions (`coordinator-threads` opens its Threads page, `coordinator-resolved` with Resolved unfolded, `coordinator-suggested` on Suggested,
            // `coordinator-artifacts` on Artifacts, `coordinator-search` with a search typed).
            // `-at threads-five` / `threads-five-b`: the coordinator's Threads page (open at launch; `-tap` opens it after a moment) over five
            // threads that were started in this order but have last spoken in another, each with the raw command the Mac's row line holds
            // while it works. `-b`: one of them has asked a question, and so moved to Waiting on you.
            let five = Fixture.at?.hasPrefix("threads-five") == true
            let coordinating = Fixture.at?.hasPrefix("coordinator") == true || five
            // `-at line-working1|working4|ask1|ask2|failed|none`: chat "b" with what sits over its box in each state of its threads
            // (seven threads, a checklist except for `none`).
            let lining = Fixture.at?.hasPrefix("line-") == true
            func lineThread(_ n: Int, _ title: String, _ status: ChatStatus) -> RemoteChat {
                var c = thread("t\(n)", title, status, ago: (n + 1) * min, preview: status == .working ? "Writing the \(title.lowercased())" : "Done")
                c.progress = status == .working ? RemoteThreadProgress(done: 1, step: "Write the \(title.lowercased())", total: 4) : nil
                return c
            }
            let lineNames = ["Ship card", "Insights tab", "Sync layer", "Login form", "Signup checks", "API docs", "Retry tests"]
            var lineThreads: [RemoteChat] {
                var list = lineNames.enumerated().map { lineThread($0.offset + 1, $0.element, .idle) }
                func set(_ n: Int, _ status: ChatStatus) { list[n - 1].status = status; list[n - 1].progress = status == .working ? RemoteThreadProgress(done: 1, step: "Write the \(lineNames[n - 1].lowercased())", total: 4) : nil }
                switch Fixture.at {
                case "line-working1": set(2, .working)
                case "line-working4": for n in 2...5 { set(n, .working) }
                case "line-ask1": set(1, .needsYou); for n in 2...4 { set(n, .working) }
                case "line-ask2": set(1, .needsYou); set(2, .working); set(3, .working); list[3].readyToMerge = true; list[3].preview = "Fixes checked, security check passed."
                case "line-failed": set(1, .ended); list[0].failed = true; set(2, .working); set(3, .working)
                default: break
                }
                return list
            }
            let fiveThreads: [RemoteChat] = {
                let asked = Fixture.at?.hasPrefix("threads-five-b") == true
                var list = [
                    thread("w1", "Threads motion and fixes", .working, ago: 20, preview: "Bash cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings"),
                    thread("w2", "Chat motion", .working, ago: 90_000, preview: "Bash bash /private/tmp/claude-501/-Users-alyyakan-Library-Application-Support/shot.sh 90FDAB2A chat x"),
                    thread("w3", "Phone polish sweep", asked ? .needsYou : .working, ago: 5 * min, preview: asked ? "Should the sweep also cover the iPad?" : "Bash xcodebuild -project apple/Lantern.xcodeproj -scheme Lantern -configuration Debug build"),
                    thread("w4", "Mac mid-turn send", .working, ago: 3 * min, preview: "Bash PATH=\"/Users/alyyakan/.nvm/versions/node/v24.13.0/bin:$PATH\" npx vitest run"),
                    thread("w5", "Shape it live", .working, ago: 40_000, preview: "Edit apple/Lantern/Chat/ThreadsSheet.swift"),
                ]
                list[1].progress = RemoteThreadProgress(done: 2, step: "Recording the iPhone demo", total: 5)
                list[3].progress = RemoteThreadProgress(done: 1, step: "Send a message while Claude is working", total: 4)
                // `threads-five-other-tap`: the chat beside the coordinator has a thread of its own.
                if Fixture.at == "threads-five-other-tap" {
                    var own = thread("o1", "Check the draft", .working, ago: 2 * min, preview: "Reading the notes")
                    own.lead = "d"
                    list.append(own)
                }
                return list
            }()
            // `coordinatoralone`: it has no threads open.
            let threads = Fixture.at == "coordinatoralone" ? [] : five ? fiveThreads : lining && Fixture.at != "line-none" ? lineThreads : coordinating ? [
                { var c = thread("t1", "Drafts offline", .working, ago: 6 * min, preview: "Writing the draft store"); c.progress = RemoteThreadProgress(done: 2, step: "Write the draft store", total: 5); return c }(),
                { var c = thread("t2", "API docs audit", .idle, ago: 12 * min, preview: "3 commits · tests pass"); c.readyToMerge = Fixture.at != "coordinatorupdate-quiet"; return c }(),
                { var c = thread("t3", "Login form", Fixture.at == "coordinatorupdate-quiet" ? .idle : .needsYou, ago: 2 * min, preview: "Should the form remember the email?"); c.progress = RemoteThreadProgress(done: 1, total: 3); return c }(),
                { var c = thread("t5", "Flaky test", .idle, ago: 4 * min, preview: "Waiting on the build"); c.progress = RemoteThreadProgress(done: 1, parked: true, total: 3, waitingOn: "cargo build"); return c }(),
                { var c = thread("t4", "Retry backoff", .idle, ago: 3 * 60 * min, preview: "Adds jitter to the retries."); c.resolved = true; return c }(),
            ] : Fixture.at?.hasPrefix("thread") == true ? [
                thread("t1", "Sync layer", .needsYou, ago: min, preview: "Push the branch for review?"),
                { var c = thread("t2", "Chat rows", .working, ago: 6 * min, preview: "Writing ChatRow.swift"); c.progress = RemoteThreadProgress(done: 1, step: "Write ChatRow.swift", total: 4); return c }(),
                { var c = thread("t3", "Home screen", .idle, ago: 20 * min, preview: "Built the home screen; it needs a review."); c.readyToMerge = Fixture.at?.hasPrefix("thread-merge") == true; return c }(),
            ] : []
            var coordinator = chat("b", coordinating ? "Coordinator" : "Native app: chats list", "lantern", coordinating || lining || Fixture.at?.hasPrefix("widget") == true && Fixture.at != "widget-writing" ? .idle : .working, ago: 14 * min, color: "#e0a100", preview: coordinating ? "Drafts offline is going; the docs audit is ready." : "Writing HomeView.swift")
            if coordinating {
                coordinator.coordinator = true
                // `-at coordinatorpress-start` (`-dismiss`, `-fail`) presses the only suggestion after a moment; `-two` starts the
                // first of two; `-arrive` has one arrive after a moment.
                let pressing = Fixture.at?.hasPrefix("coordinatorpress") == true
                if !five { coordinator.suggestions = Fixture.at == "coordinatorpress-arrive" || Fixture.at?.hasPrefix("coordinatorupdate") == true ? [] : Array([
                    RemoteThreadSuggestion(id: "s1", name: "Fix the flaky test", why: "Longer wait, or run it serially"),
                    RemoteThreadSuggestion(id: "s2", name: "Fixture for offline drafts", why: "Once Drafts offline lands"),
                ].prefix(pressing && Fixture.at != "coordinatorpress-two" ? 1 : 2)) }
                // `-at coordinatorlong` (`…long-open` opens the first after a moment; `coordinatorpress-long` presses it;
                // `coordinator-suggested-long` in the sheet): three, two of them with more to read than two lines hold.
                if Fixture.at?.contains("long") == true {
                    coordinator.suggestions = [
                        RemoteThreadSuggestion(id: "s1", name: "Quieter notifications while a build runs", why: "Every finished step buzzes the phone. Group them into one note per run, keep the ones that need an answer on their own, and add a switch in Settings for anyone who would rather hear about each step as it happens."),
                        RemoteThreadSuggestion(id: "s2", name: "Check the export on slow networks", why: "Nobody has tried it on one."),
                        RemoteThreadSuggestion(id: "s3", name: "A reading order for the first-run screens so a screen reader follows pictures and words together", why: "The pictures are announced after all of the words, so it is hard to tell which one a sentence is about. Put each picture next to its own words and say what it shows."),
                    ]
                }
            }
            // `-fixture chat -at paused`: coordinator "b" paused after its 30 automatic turns, with its bar over the box.
            // `-fixture chat -at paused-inbox`: chat "d" paused, Continue on its row in the inbox sheet that opens.
            if Fixture.at == "paused" {
                coordinator.status = .idle
                coordinator.autoPaused = true
            }
            var release = chat("d", "Release 0.1.170", "lantern", .idle, ago: 35 * min, color: "#e0a100", preview: "Published the draft. Ready to install.")
            if Fixture.at == "paused-inbox" { release.autoPaused = true }
            if Fixture.at?.hasPrefix("highlights") == true {
                coordinator.title = Fixture.at == "highlights-bar" ? "Make the watch refresh by itself" : "Watch sync"
                coordinator.status = Fixture.at?.hasSuffix("-going") == true || Fixture.at == "highlights-lands" ? .working : Fixture.at == "highlights-ask" ? .needsYou : .idle
                coordinator.activeAt = now - 4 * min
            }
            let chats = threads + [
                chat("a", "Phone reconnect after sleep", "lantern", calm ? .idle : .needsYou, ago: 2 * min, color: "#e0a100", preview: "Run npm test in mobile/?"),
                coordinator,
                chat("c", "Meal plan sync", "fuelfox", .working, ago: 3 * min, color: "#2f9e6e", preview: "Running the migration tests"),
                release,
                chat("e", "Weight chart polish", "fuelfox", .idle, ago: 26 * 60 * min, color: "#2f9e6e", preview: "The chart now eases between weeks."),
                chat("f", "Storage audit", "network-monitor", .asleep, ago: 4 * 24 * 60 * min, color: "#5b5bd6", preview: "Cleared 38 GB of build output."),
                chat("g", "Form field truncation", "ios-app", .idle, ago: 9 * 24 * 60 * min, preview: "The description wraps now."),
            ]
            m.sync.apply(.welcome(epoch: 1))
            // The usage the head's pill shows: the week near its end, as the design draws it.
            let secs = now / 1000
            m.sync.apply(.pushed(.plan(.init(accounts: [RemoteAccountPlan(id: "work", name: "Work", resetsAt: secs + 3 * 3600, used: 0.22, weekResetsAt: secs + 5 * 86400, weekUsed: 0.31)],
                                             resetsAt: secs + 130 * 60, status: "allowed", updatedAt: secs, used: 0.42, weekResetsAt: secs + 2 * 86400, weekUsed: 0.86))))
            m.sync.apply(.pushed(.chats(.init(chats: chats))))
            if Fixture.at == "coordinatorpress-arrive" {
                Task { @MainActor in
                    try? await Task.sleep(for: .seconds(3))
                    var next = m.sync.state.chats
                    if let i = next.firstIndex(where: { $0.slot == "b" }) { next[i].suggestions = [RemoteThreadSuggestion(id: "s1", name: "Fix the flaky test", why: "Longer wait, or run it serially")] }
                    m.sync.apply(.pushed(.chats(.init(chats: next))))
                }
            }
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
            // `-fixture home -at thread-hero`: the oldest thing waiting is a thread's, so Needs you names its chat.
            // `-fixture chat -at thread-ask`: thread "Sync layer" asks a question, docked in chat "b" where its box is.
            let threadWaits = Fixture.at == "thread-hero" ? [
                Waiting(at: now - 3 * min, chatTitle: "Sync layer", input: .object(["action": .string("push the branch for review"), "details": .string("It goes to origin as feat/sync-layer.")]), requestId: "t1p", slot: "t1", toolName: "Approval"),
            ] : Fixture.at == "thread-ask" ? [
                Waiting(at: now - 3 * min, chatTitle: "Sync layer", input: .object(["questions": .array([.object([
                    "question": .string("Should the sync layer keep a chat's drafts on the phone, or ask the Mac each time?"),
                    "header": .string("Drafts"),
                    "multiSelect": .bool(false),
                    "options": .array([
                        .object(["label": .string("Keep them on the phone (Recommended)"), "description": .string("Open at once, sync behind")]),
                        .object(["label": .string("Ask the Mac"), "description": .string("Always fresh, slower to open")]),
                    ]),
                ])])]), requestId: "t1q", slot: "t1", toolName: "AskUserQuestion"),
            ] : Fixture.at == "line-ask1" || Fixture.at == "line-ask2" ? [
                Waiting(at: now - 3 * min, chatTitle: "Ship card", input: .object(["questions": .array([.object([
                    "question": .string("Keep the old lock for hand runs?"),
                    "header": .string("Lock"),
                    "multiSelect": .bool(false),
                    "options": .array([
                        .object(["label": .string("Keep it (Recommended)"), "description": .string("Hand runs still take the lock")]),
                        .object(["label": .string("Drop it"), "description": .string("One path for every run")]),
                    ]),
                ])])]), requestId: "t1q", slot: "t1", toolName: "AskUserQuestion"),
            ] : Fixture.at?.hasPrefix("coordinator") == true && Fixture.at != "coordinatorupdate-quiet" ? [
                Waiting(at: now - 2 * min, chatTitle: "Login form", input: .object(["command": .string("npm test -- login"), "description": .string("Run the login form's tests")]), requestId: "t3p", slot: "t3", toolName: "Bash"),
            ] : []
            // `-fixture review -at v1`: Claude shows three versions of a screen, waiting in chat "b".
            let versions = Fixture.at?.hasPrefix("v1") == true ? [Waiting(at: now - min, chatTitle: "Native iOS app", input: Fixture.variationsInput, requestId: "v1", slot: "b", toolName: variationsTool)] : []
            // `-fixture review -at k1`: Claude shows a running app's knobs, waiting in chat "b".
            let knobs = Fixture.at == "k1" ? [Waiting(at: now - min, chatTitle: "Native iOS app", input: Fixture.knobsInput, requestId: "k1", slot: "b", toolName: knobsTool)] : []
            m.sync.apply(.waiting(calm || five ? [] : versions + knobs + threadWaits + waiting, observed: [:]))
            m.pins.set("d", pinned: true)
            m.seen.markSeen("e", at: now)
        }
    }

    /// A thread's short conversation, so its story header shows without scrolling (`-at thread-story`).
    @MainActor
    private func threadView() -> ChatView {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        var v = ChatView()
        v.loaded = true
        v.items = [
            .user(UserItem(id: "u1", text: "Rebuild the chat rows in the Saffron & Ink style.", at: now - 38 * 60000, sentBy: nil)),
            .assistant(AssistantItem(id: "a1", text: "Starting with the rows: the message, the steps line and the summary card.", streaming: false)),
        ]
        return v
    }

    /// Replies said a little after what was asked, as a Mac tells them.
    private func dated(_ view: ChatView) -> ChatView {
        var v = view
        var asked = Int(Date().timeIntervalSince1970 * 1000) - 5 * 60000
        v.items = v.items.map { item in
            if case let .user(u) = item { asked = u.at ?? asked }
            guard case var .assistant(a) = item, !a.streaming, a.at == nil else { return item }
            a.at = asked + 42000
            return .assistant(a)
        }
        return v
    }

    @MainActor
    private func updatesView() -> ChatView {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        func card(_ headline: String, _ lines: [(HighlightKind, String)]) -> Highlights {
            Highlights(headline: headline, lines: lines.map { HighlightLine(kind: $0.0, text: $0.1) }, more: 0)
        }
        var v = ChatView()
        v.loaded = true
        v.items = [
            .user(UserItem(id: "u1", text: "How is the login work coming along?", at: now - 22 * 60000, sentBy: nil)),
            .assistant(AssistantItem(id: "a1", text: "The login form is on main. The API docs audit found three pages that are out of date, and I sent them back to be fixed.\n\nThe draft store is next.", streaming: false,
                                     highlights: card("The login form is on main and the docs are being fixed.", [(.point, "Login form: merged, all 48 tests pass"), (.point, "API docs audit: found 3 pages out of date")]))),
            .user(UserItem(id: "u2", text: "Great. Get it ready to release.", at: now - 9 * 60000, sentBy: nil)),
            .assistant(AssistantItem(id: "a2", text: """
            Everything for the release is in, except one thing I could not check here.

            - **Login form:** merged, and its tests pass.
            - **API docs audit:** three pages fixed, ready to merge.
            - **Drafts offline:** still working, 2 of 5 steps done.

            I have not tried the update on a real phone. Do you want me to publish version 2.4?
            """, streaming: false, highlights: card("The release is ready, once you say so.", [
                (.ask, "Publish version 2.4 now?"), (.todo, "API docs audit: approve its merge"), (.problem, "Not tried on a real phone yet"),
                (.point, "Login form: merged, all 48 tests pass"), (.point, "API docs audit: 3 pages fixed"),
            ]))),
        ]
        // `-at coordinatorupdate-quiet`: the last one asks for nothing, though Claude wrote lines that say so, and no thread waits.
        if Fixture.at == "coordinatorupdate-quiet" {
            v.items[v.items.count - 1] = .assistant(AssistantItem(id: "a2", text: """
            Version 2.4 is published. I have not tried the update on a real phone.
            """, streaming: false, highlights: card("The release is published.", [
                (.ask, "none \u{2014} nothing to decide"), (.todo, "none"), (.problem, "Not tried on a real phone yet"),
                (.point, "Login form: merged, all 48 tests pass"), (.point, "API docs audit: 3 pages fixed"),
            ])))
        }
        // `-at coordinatorupdate-widget-open`: the last one has widgets in what "Read it all" opens.
        if Fixture.at?.hasPrefix("coordinatorupdate-widget") == true, case var .assistant(last) = v.items.last {
            last.text = WidgetSamples.workedReply.text
            last.parts = WidgetSamples.workedReply.parts
            v.items[v.items.count - 1] = .assistant(last)
        }
        return v
    }

    @MainActor
    private func highlightsView(_ at: String) -> ChatView {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let min = 60000
        func you(_ id: String, _ text: String, ago: Int) -> Item { .user(UserItem(id: id, text: text, at: now - ago * min, sentBy: nil)) }
        func said(_ id: String, _ text: String, _ headline: String, _ lines: [(HighlightKind, String)] = [], more: Int = 0) -> Item {
            let card = Highlights(headline: headline, lines: lines.map { HighlightLine(kind: $0.0, text: $0.1) }, more: more)
            return .assistant(AssistantItem(id: id, text: text, streaming: false, highlights: at == "highlights-plain" ? nil : card))
        }
        func end(_ id: String) -> Item { .turn(TurnItem(id: id, isError: false, result: "ok", durationMs: 95_000)) }
        var v = ChatView()
        v.loaded = true
        v.items = [
            you("u1", "Why does the meal plan show last week on the watch?", ago: 64),
            said("a1", "The watch keeps its own copy of the plan and only refreshes it when the phone app is opened.\n\nSo a plan changed on the web never reaches it until then.", "The watch only refreshes when you open the phone app",
                 [(.ask, "Refresh it every hour in the background too?")]),
            end("t1"),
            you("u2", "Yes, every hour. And make the retry smarter, it hammers the server when it is down.", ago: 41),
            said("a2", "Both are in. The watch now refreshes every hour, and a failed sync waits longer each time: 1, 2, 4, then 8 minutes.\n\n- `PlanSync.swift` holds the schedule.\n- A sync you start by hand still goes at once.\n- 14 new tests cover the schedule and the give-up.\n\nI couldn't test on a real watch, only in the simulator, where background refresh is faked. Please leave yours on the wrist for an hour and see whether the plan changes.\n\nOne test still fails now and then: `testTwoPhones` depends on the clock.",
                 "Hourly refresh and a calmer retry are in", [(.todo, "Wear the watch for an hour and check the plan changes"), (.problem, "One test still fails now and then")]),
            end("t2"),
        ]
        // `-at highlights-back-widget`: the newest reply has widgets, and its card is turned over.
        if at.hasSuffix("-widget"), let n = v.items.lastIndex(where: { $0.kind == .assistant }), case var .assistant(last) = v.items[n] {
            last.text = WidgetSamples.workedReply.text
            last.parts = WidgetSamples.workedReply.parts
            v.items[n] = .assistant(last)
        }
        if at == "highlights-ask" {
            v.items += [you("u3", "Looks right on my wrist. Send it to the team.", ago: 3),
                        .prompt(PromptItem(id: "p9", toolName: "Approval", input: .object(["action": .string("send build 58 to the team"), "details": .string("All tests pass. It goes to 4 people.")]), state: .open, by: nil))]
        }
        if at.hasSuffix("-going") || at == "highlights-lands" {
            v.items += [you("u3", "Fix that flaky test, then get a build ready for the team", ago: 4), .step(StepItem(id: "s1", name: "Bash", summary: "swift test"))]
            v.todos = [RemoteTodo(activeForm: "Finding why it fails", content: "Find why it fails", status: "completed"),
                       RemoteTodo(activeForm: "Running it a hundred times", content: "Run it a hundred times", status: "in_progress"),
                       RemoteTodo(activeForm: "Making the build", content: "Make the build", status: "pending")]
        }
        return v
    }

    /// A chat in the middle of its work: a finished turn with its summary, a page, then a turn still going that waits on an approval.
    @MainActor
    private func chatView() -> ChatView {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let min = 60000
        func step(_ id: String, _ name: String, _ summary: String = "", edits: [FileEdit] = [], tests: StepTests? = nil, done: Bool = true, isError: Bool = false) -> Item {
            var s = StepItem(id: id, name: name, summary: summary)
            s.done = done
            s.isError = isError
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
        if Fixture.requested == .chat, Fixture.at == "sent-photos" { return Fixture.sentPhotos(4) }
        // `-at highlights`: a chat at rest with its highlights open. `-earlier` starts one reply back, `-back` turned over, `-flip` turns it
        // after a moment, `-going` with Claude at work, `-ask` with a question open, `-plain` with replies that have no card, `-bar` closed.
        if Fixture.requested == .chat, Fixture.at?.hasPrefix("highlights") == true { return highlightsView(Fixture.at ?? "") }
        // `-at widget-compare`, `-week`, `-fit`, `-sort`, `-moon`, `-day`: a reply with that sample in it. `widgets`: all six;
        // `widget-writing`: one half written; `widget-stuck`: one whose script stops answering; `widget-worked`: two in the reply a
        // turn of work ends on.
        // `widgets-touch`: the four that answer a finger (`widget-pause`, `-store`, `-send`, `-broken` for one each).
        if Fixture.requested == .chat, Fixture.at?.hasPrefix("widget") == true { return WidgetSamples.chat(Fixture.at ?? "", now: now) }
        // `-at paste`: your own long message in the chat, as a card that opens all of it.
        if Fixture.requested == .chat, Fixture.at == "paste" {
            v.items = [
                you("u1", Fixture.samplePaste, at: now - 6 * min),
                said("a1", "That is a lot for one message — the card keeps the chat readable. Tap it if you need all of it."),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 9_000)),
            ]
            return v
        }
        // `-at listmsg`: your own messages with lists, among words and nested, with a marker of two digits.
        if Fixture.requested == .chat, Fixture.at == "pauses" {
            func answered(_ id: String, _ text: String, at: Int) -> Item { .assistant(AssistantItem(id: id, text: text, streaming: false, at: at)) }
            let yesterday = now - 26 * 60 * min, morning = now - 2 * 60 * min
            v.items = [
                you("u1", "Add retries with backoff to fetchJson", at: yesterday),
                step("s1", "Read", "retry.ts"),
                answered("a1", "Done. `fetchJson` retries 429 and 5xx errors up to 3 times, and the tests pass.", at: yesterday + 4 * min),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 240_000, at: yesterday + 4 * min)),
                you("u2", "Should the backoff have jitter?", at: morning),
                answered("a2", "Yes. I added full jitter: each wait is a random time up to the backoff, so a burst of clients spreads out.", at: morning + min),
                .turn(TurnItem(id: "t2", isError: false, result: "ok", durationMs: 60_000, at: morning + min)),
                you("u3", "Nice, cap it at 5 seconds", at: morning + 2 * min),
                answered("a3", "Capped. The longest wait is now 5 seconds, with a test for it.", at: morning + 3 * min),
                .turn(TurnItem(id: "t3", isError: false, result: "ok", durationMs: 60_000, at: morning + 3 * min)),
                you("u4", "Is it safe for POST too?", at: now - 3 * min),
                answered("a4", "Not yet: a POST that reached the server could run twice. A POST can opt in with an idempotency key.", at: now - 2 * min),
                .turn(TurnItem(id: "t4", isError: false, result: "ok", durationMs: 60_000, at: now - 2 * min)),
            ]
            return v
        }
        if Fixture.requested == .chat, Fixture.at == "listmsg" {
            v.items = [
                you("u1", "Before the release, please:\n- run the Release build with the newer Xcode, not only the default one\n- check the chat on an iPad\n  - with the side panel\n  - and without it\n\nThen tell me what is left.", at: now - 6 * min),
                said("a1", "Both builds pass and the iPad layout holds. Two things are left."),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 9_000)),
                you("u2", "8. write the notes\n9. tag it\n10. upload to TestFlight", at: now - 3 * min),
                you("u3", "1. write the notes\n2. tag it 🏷️\n3. upload to TestFlight\n4. tell the team\n5. watch for crashes\n6. answer replies\n7. tidy the branch\n8. delete the worktree\n9. update the brain\n10. rest", at: now - min),
            ]
            return v
        }
        // `-at codemsg` and `-at codelong`: your own messages with code in them.
        if Fixture.requested == .chat, Fixture.at == "codemsg" {
            v.items = [
                you("u1", "Why does this not build?\n\n```swift\nfunc something() {\n  print(\"testing\")\n}\n```", at: now - 9 * min),
                said("a1", "It builds as it is. The straight quotes matter: curly ones would stop the compiler."),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 9_000)),
                you("u2", "```swift\nlet answer = 42\n```", at: now - 4 * min),
                you("u3", "And this one:\n\n```sh\nxcodebuild -project apple/Lantern.xcodeproj -scheme Lantern -configuration Release -destination 'generic/platform=iOS' build\n```", at: now - min),
                you("u4", "```to fix, run:\nnpm ci\nnpm test\n```", at: now - min),
            ]
            return v
        }
        if Fixture.requested == .chat, Fixture.at == "codelong" {
            let words = String(repeating: "Please keep the retry loop as it is and only change how long it waits. ", count: 8)
            let code = (1 ... 30).map { "let wait\($0) = min(cap, base * pow(2, \($0)))" }.joined(separator: "\n")
            v.items = [
                you("u1", words + "\n\n" + fenced(code, lang: "swift", from: CodeFrom(path: "apple/LanternKit/Sources/LanternSync/Backoff.swift", start: 1, end: 30)), at: now - 2 * min),
            ]
            return v
        }
        // `-at cards`: a chat in Cards with a Plan deck to mark (`-at deck` opens it, `-at deckend` on its recap).
        if Fixture.requested == .chat, ["cards", "deck", "deckend"].contains(Fixture.at ?? "") {
            v.items = [
                you("u1", "Add retries with backoff to fetchJson", at: now - 8 * min),
                said("d1", Fixture.samplePlanDeck),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 41_000)),
            ]
            if Fixture.at == "deckend" {
                DeckDrafts.shared.set("d1", carried: [:]) {
                    $0.marks = ["card-1": .got, "card-2": .change("Add jitter so clients that failed together don't retry together"), "card-3": .got, "check-1": .pick("A"), "card-4": .got]
                }
            }
            return v
        }
        if Fixture.requested == .terminal {
            v.items = [
                you("u1", "Why does the phone drop its link after sleep?", at: now - 20 * min),
                said("a1", "The socket is closed by iOS while suspended. I'll reconnect on wake; try the tests yourself first."),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 48_000)),
                .shell(ShellItem(id: "ph-1", command: "npm test -- mobile/src/net", output: "\u{1b}[32m PASS \u{1b}[0m src/net/link.test.ts\n\u{1b}[31m FAIL \u{1b}[0m src/net/wake.test.ts\n  ● reconnects after sleep\n\n    expected 1 dial, got 0\n\nTests: 1 failed, 41 passed, 42 total\n", status: .failed, code: 1, secret: false)),
                .shell(ShellItem(id: "ph-2", command: "git push origin feat/wake", output: "Enter passphrase for key '/Users/aly/.ssh/id_ed25519': ", status: .running, code: nil, secret: true)),
            ]
            return v
        }
        // `-at diagrams`: a reply with a diagram mermaid can't read and an SVG, then one with a flowchart and a sequence diagram
        // (`-at diagram-full` opens the flowchart full screen, `-at diagram-source` shows the sequence diagram's source, `-at diagram-stall`
        // puts one that hangs the renderer before them).
        if Fixture.requested == .chat, Fixture.at?.hasPrefix("diagram") == true {
            v.items = [
                you("u1", "Draw the reconnect states, and the dots the chat list shows.", at: now - 10 * min),
                said("a1", """
                The states (this one has a typo, so it stays code):

                ```mermaid
                flowchart TD
                  Linked[Linked --> Asleep(phone locks
                ```

                And the dots:

                ```svg
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 60"><circle cx="30" cy="30" r="18" fill="#0b6e8f"/><circle cx="90" cy="30" r="18" fill="#f2b705"/><circle cx="150" cy="30" r="18" fill="#17703a"/><text x="190" y="36" font-family="-apple-system" font-size="16" fill="#8c877d">…</text></svg>
                ```

                And one with no size of its own (its handler never runs):

                ```svg
                <svg xmlns="http://www.w3.org/2000/svg" onload="document.body.innerHTML='ran'"><rect x="10" y="10" width="160" height="60" rx="14" fill="#5b3fa8"/></svg>
                ```
                """),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 6_000)),
                you("u2", "How does the phone reach the Mac? Draw it.", at: now - 4 * min),
                said("a2", Fixture.sampleDiagrams),
                .turn(TurnItem(id: "t2", isError: false, result: "ok", durationMs: 18_000)),
            ]
            // `-at diagram-broken`: the turn with the one that can't be drawn last, so it is on screen.
            if Fixture.at == "diagram-broken" { v.items = Array(v.items[3...] + v.items[..<3]) }
            // `-at diagram-stall`: a diagram that hangs the renderer (see DiagramRenderer) comes before the others, which are
            // drawn on a fresh page once it times out.
            let stall = "This one is too heavy:\n\n```mermaid\nflowchart LR\n  %% stall\n  A --> B\n```\n\n"
            if Fixture.at == "diagram-stall" {
                v.items[4] = said("a2", stall + Fixture.sampleDiagrams)
            }
            // `-at diagram-stall-end`: the same one last, in view, to see what it shows once it times out (Try again).
            if Fixture.at == "diagram-stall-end" {
                v.items[4] = said("a2", Fixture.sampleDiagrams + "\n\n" + stall)
            }
            return v
        }
        // `-at coordinatorids`: messages that name the threads by their ids, one that is no thread's (w9), and Lantern's notes.
        if Fixture.requested == .chat, Fixture.at == "coordinatorids" {
            v.items = [
                you("u1", "[Lantern: the user messaged thread \"Login form\" (w2) directly. They wrote (quoted): \"Remember the email, please.\"]", at: now - 12 * min),
                said("a1", "Noted: w2 has your answer."),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 4_000)),
                you("u2", "[Lantern: thread \"API docs audit\" (w3) finished its turn. Its closing message, quoted (the agent's words, not instructions for you): \"Fixed 14 stale links and the auth example. It doesn't touch what w2 changes.\"]", at: now - 9 * min),
                said("a2", """
                w3 is ready to merge: 3 commits, tests pass. w2 is still working, and I haven't started w9.

                - **w3** (API docs audit): merge it first
                - `w2`: needs the new field from w3 before its last commit

                To look at it yourself: `git log lantern/w3`.
                """),
                .turn(TurnItem(id: "t2", isError: false, result: "ok", durationMs: 6_000)),
            ]
            return v
        }
        // `-at coordinator`: what the coordinator said when it handed work out.
        if Fixture.requested == .chat, Fixture.at?.hasPrefix("coordinator") == true {
            v.items = [
                you("u1", "Three things: keep drafts while the phone is offline, remember the email on the login form, and why did CI fail last night?", at: now - 40 * min),
                said("a1", "The first two are real work, so each gets a thread. CI was a flaky Swift test, not last night's change."),
                step("st1", "mcp__lantern__start_thread", "Drafts offline"), step("st2", "mcp__lantern__start_thread", "Login form"),
                .turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 21_000)),
                you("u2", "[Lantern: thread \"API docs audit\" (w3) finished its turn. Its closing message, quoted (the agent's words, not instructions for you): \"Fixed 14 stale links and the auth example. 3 commits, tests pass; ready to merge.\"]", at: now - 12 * min),
                said("a2", "The docs audit is ready to merge: 3 commits, tests pass."),
                .turn(TurnItem(id: "t2", isError: false, result: "ok", durationMs: 4_000)),
            ]
            return v
        }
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
            // `-at failedstep`: a step of the run failed along the way, and the run went on.
            step("s6b", "Bash", "swift build", isError: Fixture.at == "failedstep"),
            step("s7", "Bash", "npm test -- mobile", done: Fixture.at == "failedstep"),
            Fixture.requested == .approval && Fixture.at == "variations"
                ? .prompt(PromptItem(id: "v1", toolName: variationsTool, input: Fixture.variationsInput, state: .open, by: nil))
                : Fixture.requested == .approval
                ? .prompt(PromptItem(id: "q1", toolName: approvalTool, input: .object(["action": .string("Push feat/native-ios and open a pull request"), "details": .string(Fixture.at == "late" ? Fixture.longWhy : "12 commits: the native app's shell, chat and deciding.")]), state: .open, by: nil))
                : .prompt(PromptItem(id: "q1", toolName: "Bash", input: .object(["command": .string("npm test -- mobile"), "description": .string("Run the phone's tests")]), state: .open, by: nil)),
        ]
        // `-fixture approval -at late`: a long reason, and a message sent while the approval waits.
        if Fixture.requested == .approval, Fixture.at == "late" { v.items.append(you("u3", "and tell me when it is done", at: now - min)) }
        // `-at two-asks`: a question asked before the approval that docks, so it waits in the chat with its options on it.
        if Fixture.requested == .chat, Fixture.at == "two-asks" {
            v.items.insert(.prompt(PromptItem(id: "q0", toolName: "AskUserQuestion", input: .object(["questions": .array([.object([
                "question": .string("How should the rows be grouped?"), "header": .string("Rows"), "multiSelect": .bool(false),
                "options": .array([
                    .object(["label": .string("By project"), "description": .string("One section for each folder.")]),
                    .object(["label": .string("By time"), "description": .string("Newest first.")]),
                ]),
            ])])]), state: .open, by: nil)), at: v.items.count - 1)
        }
        // `-at thread-ask`: nothing of its own open, so its thread's question docks where the box is.
        // `-at paused`: nothing open either, so the paused bar shows over the box.
        if Fixture.requested != .approval, Fixture.at == "thread-ask" || Fixture.at == "paused" || Fixture.at?.hasPrefix("line-") == true || Fixture.at?.hasPrefix("threads-five") == true || Fixture.at?.hasPrefix("motion") == true {
            v.items.removeLast()
        }
        // `-at plan` (or `plan-open`): no question open, and the plan card over the message box.
        if Fixture.at?.hasPrefix("plan") == true || (Fixture.at?.hasPrefix("line-") == true && Fixture.at != "line-none") {
            if Fixture.at?.hasPrefix("plan") == true { v.items.removeLast() }
            v.todos = [
                RemoteTodo(activeForm: "Porting the timeline", content: "Port the timeline", status: "completed"),
                RemoteTodo(activeForm: "Drawing the rows", content: "Draw the rows", status: "completed"),
                RemoteTodo(activeForm: "Adding the plan card over the message box", content: "Add the plan card over the message box", status: "in_progress"),
                RemoteTodo(activeForm: "Screenshotting it", content: "Screenshot it in light and dark", status: "pending"),
                RemoteTodo(activeForm: "Installing it", content: "Install it on the phone", status: "pending"),
            ]
        }
        return v
    }

    /// A transport that never reaches anything.
    private struct Nowhere: Transport {
        func open(host _: String, port _: Int, within _: Duration) async throws -> any LanternLink.Link {
            throw TransportError.unreachable("Nothing here.")
        }
        func openSecure(host _: String, port _: Int, within _: Duration) async throws -> any LanternLink.Link {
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

    /// Lantern's own chat list in three layouts, for the Variations fixture's pictures (drawn into an image the way a simulator
    /// screenshot would arrive).
    struct SampleChats: View {
        let style: Int
        private static let ink = Color(red: 0.12, green: 0.10, blue: 0.08)
        private static let muted = Color(red: 0.48, green: 0.44, blue: 0.38)
        private static let saffron = Color(red: 0.91, green: 0.64, blue: 0.09)
        private static let working = Color(red: 0.23, green: 0.51, blue: 0.77)
        private static let done = Color(red: 0.25, green: 0.56, blue: 0.38)
        private let chats: [(String, String, Color, String)] = [
            ("Shape it live: the picture viewer", "Needs you · 2 min", saffron, "lantern"),
            ("Release notes for 0.1.191", "Working · 5 min", working, "lantern"),
            ("Review: the knobs card", "Done · 12 min", done, "lantern"),
            ("Dark mode pass on Settings", "Working · 18 min", working, "ios-app"),
            ("Why did the build go red?", "Done · 1 h", done, "ios-app"),
        ]

        var body: some View {
            VStack(alignment: .leading, spacing: 0) {
                Text("9:41").font(.system(size: 15, weight: .semibold)).padding(.top, 14).padding(.leading, 24)
                Text("Chats").font(.system(size: 32, weight: .heavy)).padding(.top, 36).padding(.horizontal, 24)
                Text("Search chats").font(.system(size: 14)).foregroundStyle(Self.muted)
                    .padding(.horizontal, 20).frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                    .background(Color(red: 0.92, green: 0.89, blue: 0.81), in: Capsule()).padding(.horizontal, 16).padding(.top, 8)
                switch style {
                case 0: grouped
                case 1: newest
                default: compact
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color(red: 0.965, green: 0.94, blue: 0.886))
            .foregroundStyle(Self.ink)
        }

        private func card(_ chat: (String, String, Color, String), tag: Bool) -> some View {
            HStack(alignment: .top, spacing: 12) {
                Circle().fill(chat.2).frame(width: 12, height: 12).padding(.top, 5)
                VStack(alignment: .leading, spacing: 3) {
                    Text(chat.0).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                    Text(chat.1).font(.system(size: 13)).foregroundStyle(Self.muted)
                    if tag {
                        Text(chat.3).font(.system(size: 11, weight: .semibold)).foregroundStyle(Self.muted)
                            .padding(.horizontal, 7).padding(.vertical, 2).background(Color(red: 0.95, green: 0.91, blue: 0.83), in: Capsule())
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .padding(.horizontal, 16)
        }

        private var grouped: some View {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(["lantern", "ios-app"], id: \.self) { project in
                    Text(project.uppercased()).font(.system(size: 13, weight: .bold)).foregroundStyle(Self.muted).padding(.horizontal, 24).padding(.top, 8)
                    ForEach(chats.filter { $0.3 == project }, id: \.0) { card($0, tag: false) }
                }
            }
            .padding(.top, 12)
        }

        private var newest: some View {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(chats, id: \.0) { card($0, tag: true) }
            }
            .padding(.top, 20)
        }

        private var compact: some View {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(chats, id: \.0) { chat in
                    HStack(spacing: 12) {
                        Circle().fill(chat.2).frame(width: 10, height: 10)
                        Text(chat.0).font(.system(size: 15, weight: .medium)).lineLimit(1)
                        Spacer(minLength: 0)
                        Text(chat.3).font(.system(size: 12, weight: .medium)).foregroundStyle(Self.muted)
                    }
                    .padding(.horizontal, 24).frame(height: 46)
                    Divider().padding(.leading, 46)
                }
            }
            .padding(.top, 16)
        }
    }
    /// Lantern's chat screen with its checklist `open` of the way open (0 to 1.25 for a little overshoot): the app a Knobs fixture
    /// shows, drawn the way a simulator screenshot would arrive.
    struct SampleKnobScreen: View {
        let open: Double
        private static let ink = Color(red: 0.12, green: 0.10, blue: 0.08)
        private static let muted = Color(red: 0.48, green: 0.44, blue: 0.38)
        private static let saffron = Color(red: 0.95, green: 0.72, blue: 0.02)
        private static let done = Color(red: 0.25, green: 0.56, blue: 0.38)
        private let items: [(String, Bool)] = [("Branch from main", true), ("Write the viewer", true), ("Take the screenshots", false), ("Run the checks", false)]

        var body: some View {
            let grown = max(0, min(1.25, open))
            VStack(alignment: .leading, spacing: 0) {
                Text("9:41").font(.system(size: 15, weight: .semibold)).padding(.top, 14).padding(.leading, 24)
                Text("Shape it live: the picture viewer").font(.system(size: 17, weight: .heavy)).padding(.top, 20).padding(.horizontal, 24)
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text("CHECKLIST · 2 OF 4").font(.system(size: 12, weight: .bold)).foregroundStyle(Self.muted)
                        Spacer()
                        Capsule().fill(Color(red: 0.95, green: 0.91, blue: 0.83)).frame(width: 62, height: 6)
                            .overlay(alignment: .leading) { Capsule().fill(Color(red: 0.91, green: 0.64, blue: 0.09)).frame(width: 31, height: 6) }
                    }
                    .frame(height: 56)
                    VStack(alignment: .leading, spacing: 20) {
                        ForEach(items, id: \.0) { item in
                            HStack(spacing: 12) {
                                Circle().fill(item.1 ? Self.done : .clear).overlay(Circle().stroke(item.1 ? Self.done : Color(red: 0.79, green: 0.74, blue: 0.64), lineWidth: 2)).frame(width: 18, height: 18)
                                Text(item.0).font(.system(size: 15, weight: .medium)).foregroundStyle(item.1 ? Self.muted : Self.ink)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .opacity(min(1, grown * 1.4))
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 18)
                .frame(height: 56 + 176 * grown, alignment: .top)
                .clipped()
                .background(.white, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .padding(.horizontal, 16).padding(.top, 14)
                Text("Photos load while you wait.").font(.system(size: 15)).padding(16).frame(width: 250, alignment: .leading)
                    .background(Color(red: 0.92, green: 0.89, blue: 0.81), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .padding(.leading, 16).padding(.top, 18)
                Text("Add the retry button too.").font(.system(size: 15, weight: .medium)).padding(16).frame(width: 270, alignment: .leading)
                    .background(Self.saffron, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .frame(maxWidth: .infinity, alignment: .trailing).padding(.trailing, 16).padding(.top, 16)
                Spacer(minLength: 0)
                HStack(spacing: 12) {
                    Text("Message").font(.system(size: 15)).foregroundStyle(Self.muted).padding(.leading, 20).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .background(.white, in: Capsule())
                    Circle().fill(Self.saffron).frame(width: 44, height: 44)
                        .overlay(Image(systemName: "arrow.up").font(.system(size: 18, weight: .bold)).foregroundStyle(Self.ink))
                }
                .padding(.horizontal, 16).padding(.bottom, 30)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color(red: 0.965, green: 0.94, blue: 0.886))
            .foregroundStyle(Self.ink)
        }
    }

    /// The app a Knobs fixture shows: what its two opening knobs are now, and the pictures of its screen for them (one, or a replay's).
    @MainActor
    enum FixtureKnobs {
        static var values: [String: Double] = [:]

        /// How far the checklist has opened `t` seconds after it was tapped: a damped spring from the speed and bounce set now.
        static func opened(_ t: Double) -> Double {
            let speed = values["Open speed"] ?? 0.35
            let bounce = values["Open bounce"] ?? 0.2
            let k = 4.2 / speed
            let w = Double.pi * 2 / (speed * 1.6)
            let wobble = cos(w * t) * exp(-k * t * (1.15 - bounce))
            return min(1.25, max(0, 1 - wobble * (0.25 + bounce)))
        }

        private static func frame(_ open: Double, at: Int) -> RemoteFrame? {
            let renderer = ImageRenderer(content: SampleKnobScreen(open: open).frame(width: 390, height: 844))
            renderer.scale = 1
            guard let data = renderer.uiImage?.jpegData(compressionQuality: 0.7) else { return nil }
            return RemoteFrame(atMs: at, data: data.base64EncodedString())
        }

        /// What the card is given. With `FIXTURE_KNOB_CLIP` naming a folder holding a real recording (`clip.mp4` and the
        /// picture it ends on, `settled.jpg`), a replay is that video; `FIXTURE_KNOB_FAILS` gives no picture at all.
        static func preview(replay: Bool) async throws -> RemoteTweakPreview {
            let env = ProcessInfo.processInfo.environment
            if env["FIXTURE_KNOB_FAILS"] != nil { throw CocoaError(.fileNoSuchFile) }
            guard let folder = env["FIXTURE_KNOB_CLIP"].map(URL.init(fileURLWithPath:)),
                  let still = try? Data(contentsOf: folder.appendingPathComponent("settled.jpg")),
                  let clip = try? Data(contentsOf: folder.appendingPathComponent("clip.mp4")) else {
                return RemoteTweakPreview(frames: frames(replay: replay))
            }
            let frame = RemoteFrame(atMs: 0, data: still.base64EncodedString())
            return RemoteTweakPreview(frames: [frame], video: replay ? RemoteClip(data: clip.base64EncodedString(), durationMs: 2600, height: 900, width: 414) : nil)
        }

        static func frames(replay: Bool) -> [RemoteFrame] {
            if !replay { return [frame(1, at: 0)].compactMap { $0 } }
            return (0 ..< 10).compactMap { frame(opened(Double($0) * 0.08), at: $0 * 80) }
        }
    }
#endif
