#if DEBUG
    import LanternProtocol
    import LanternStore
    import LanternSync
    import LanternView
    import SwiftUI

    /// A scripted Mac, for looking at the chat's motion with no Mac: `-fixture chat -at motion` plays one turn (you send a message,
    /// Claude works through some steps, streams a reply, finishes, and asks you to approve a plan) and `-at motion-up` does the same
    /// with the reader scrolled up first (`-at motion-read`: the reader scrolls up while Claude works). Pair it with `-motionSlow 6` to watch each
    /// animation at a sixth of its speed; every pause below is slowed with it, so one thing happens at a time. Debug builds only.
    @MainActor
    enum MotionDemo {
        static var requested: Bool { Fixture.requested == .chat && (Fixture.at ?? "").hasPrefix("motion") }
        private static var base: ChatView?
        /// One script per launch, however often the screen is rebuilt.
        private static var started = false

        static let reply = """
        Backoff is in. `fetchJson` now retries up to three times, waiting 200 ms, then 400, then 800, with a little jitter so clients that failed together don't retry together.

        - Only network errors and 5xx answers retry; a 4xx answer fails at once.
        - The old behaviour stays behind `retries: 0`.
        - Four new tests cover the schedule and the give-up.

        ```swift fetchJson.swift:12
        for attempt in 0 ... retries {
            do { return try await load(url) }
            catch where attempt < retries { try await sleep(backoff(attempt)) }
        }
        ```

        Want me to wire the same schedule into the upload helper?
        """

        static func run(
            model: AppModel, slot: String, say: @escaping (String) -> Void, scrollUp: @escaping () -> Void, tapPill: @escaping () -> Void
        ) async {
            guard requested, !started else { return }
            started = true
            // Its own task, so the screen being rebuilt (which cancels the task it was started from) doesn't cut its pauses short.
            Task { await script(model: model, slot: slot, say: say, scrollUp: scrollUp, tapPill: tapPill) }
        }

        private static func script(
            model: AppModel, slot: String, say: @escaping (String) -> Void, scrollUp: @escaping () -> Void, tapPill: @escaping () -> Void
        ) async {
            let sync = model.sync
            if base == nil { base = sync.state.views[slot] }
            guard let base else { return }
            sync.pretend(base.settled(), for: slot)
            func edit(_ change: (inout ChatView) -> Void) {
                guard var v = sync.state.views[slot] else { return }
                change(&v)
                sync.pretend(v, for: slot)
            }
            func status(_ s: ChatStatus) {
                var chats = sync.state.chats
                guard let i = chats.firstIndex(where: { $0.slot == slot }) else { return }
                chats[i].status = s
                sync.apply(.pushed(.chats(.init(chats: chats))))
                sync.flush()
            }
            func pause(_ s: Double) async { try? await Task.sleep(for: .seconds(s * Motion.slow)) }
            // `motion-widget…`: a widget arriving in a reply (MotionWidget.swift).
            if Fixture.at?.hasPrefix("motion-widget") == true {
                return await widgetArrives(base.settled(), sync: sync, slot: slot, scrollUp: scrollUp)
            }
            // `motion-long…`: the jump button in a chat of hundreds of rows (MotionLong.swift).
            if Fixture.at?.hasPrefix("motion-long") == true {
                return await longChat(base.settled(), sync: sync, slot: slot, status: status, scrollUp: scrollUp, tapPill: tapPill)
            }
            status(.idle)
            // Slowed down for a look, the old card takes longer to leave; wait for it so the send is alone on the screen.
            await pause(1.4)
            if Fixture.at == "motion-up" {
                scrollUp()
                await pause(0.8)
            }
            say("Can you make fetchJson back off between retries, and keep the old behaviour behind a flag?")
            await pause(0.5)
            // The Mac takes it.
            if case let .user(u)? = sync.state.views[slot]?.items.last(where: { $0.kind == .user }), u.id.hasPrefix("local-") {
                sync.apply(.sent(slot: slot, clientId: String(u.id.dropFirst("local-".count)), since: 0))
                sync.flush()
            }
            status(.working)
            await pause(0.9)
            func step(_ id: String, _ name: String, _ summary: String, edits: [FileEdit] = [], tests: StepTests? = nil) {
                edit {
                    for i in $0.items.indices {
                        if case var .step(s) = $0.items[i], !s.done { s.done = true; $0.items[i] = .step(s) }
                    }
                    var s = StepItem(id: id, name: name, summary: summary)
                    s.edits = edits
                    s.tests = tests
                    $0.items.append(.step(s))
                }
            }
            step("m1", "Read", "fetchJson.ts")
            await pause(0.8)
            // `motion-read`: the person scrolls back to read while Claude keeps working, and must not be dragged down.
            if Fixture.at == "motion-read" || Fixture.at == "motion-flick" || Fixture.at == "motion-jump" { scrollUp() }
            step("m2", "Read", "retry.ts")
            await pause(0.8)
            step("m3", "Edit", "", edits: [FileEdit(path: "apple/Lantern/Net/fetchJson.swift", created: false, added: 31, removed: 6)])
            await pause(0.9)
            step("m4", "Bash", "swift test", tests: StepTests(passed: 247, failed: 0, skipped: 0))
            await pause(0.9)
            edit {
                for i in $0.items.indices {
                    if case var .step(s) = $0.items[i], !s.done { s.done = true; $0.items[i] = .step(s) }
                }
                $0.items.append(.assistant(AssistantItem(id: "ma1", text: "", streaming: true)))
            }
            // The reply, streamed a few words at a time.
            let words = reply.split(separator: " ", omittingEmptySubsequences: false).map(String.init)
            var text = ""
            for (n, word) in words.enumerated() {
                text += (n == 0 ? "" : " ") + word
                let shown = text
                edit { v in
                    if let i = v.items.lastIndex(where: { $0.kind == .assistant }), case var .assistant(a) = v.items[i] {
                        a.text = shown
                        v.items[i] = .assistant(a)
                    }
                }
                // `motion-jump`: the reader taps the "New message" pill a third of the way through the reply, while it is still streaming.
                if Fixture.at == "motion-jump", n == words.count / 3 { tapPill() }
                // Not slowed: it is the Mac's speed, not an animation's.
                try? await Task.sleep(for: .milliseconds(35))
            }
            await pause(0.4)
            edit { v in
                if let i = v.items.lastIndex(where: { $0.kind == .assistant }), case var .assistant(a) = v.items[i] {
                    a.streaming = false
                    v.items[i] = .assistant(a)
                }
                v.items.append(.turn(TurnItem(id: "mt1", isError: false, result: "ok", durationMs: 21000)))
            }
            status(.idle)
            await pause(1.6)
            // A plan to approve: it arrives in the chat as a card, and is answered.
            edit {
                $0.items.append(.prompt(PromptItem(id: "mp1", toolName: "ExitPlanMode", input: .object(["plan": .string("1. Share the backoff with the upload helper\n2. Add a `retries` setting\n3. Document it")]), state: .open, by: nil)))
            }
            await pause(3.0)
            edit { v in
                if let i = v.items.lastIndex(where: { $0.kind == .prompt }), case var .prompt(p) = v.items[i] {
                    p.state = .allowed
                    v.items[i] = .prompt(p)
                }
            }
        }
    }

    private extension ChatView {
        /// The chat as it opens for the demo: nothing running, nothing asking.
        func settled() -> ChatView {
            var v = self
            v.items = v.items.compactMap { item in
                switch item {
                case var .step(s): s.done = true; return .step(s)
                case .prompt: return nil
                default: return item
                }
            }
            return v
        }
    }
#endif
