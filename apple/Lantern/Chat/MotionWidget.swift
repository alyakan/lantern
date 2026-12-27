#if DEBUG
    import LanternProtocol
    import LanternStore
    import LanternSync
    import LanternView

    /// `-fixture chat -at motion-widget` plays a reply with a widget in it, as a shipped build shows one (its script off): words,
    /// the widget written a piece at a time, finished, then more words. `motion-widget-up` has the reader a little way up first.
    /// The chat is renamed "Ready" in the same update that finishes the widget, so a recording says when that was.
    extension MotionDemo {
        static func widgetArrives(_ settled: ChatView, sync: LanternStore.Sync, slot: String, scrollUp: () -> Void) async {
            WidgetBox.scripts = WidgetBox.shippedScripts
            let sample = WidgetSamples.compare
            var view = settled
            // Plain words only before it, enough that the chat scrolls: a recording is measured by the one card in it.
            view.items = (1 ... 6).map { n in
                .assistant(AssistantItem(id: "w-old\(n)", text: "Drafts are read back when the screen opens. Nothing typed is lost when the app is closed, and a draft that was sent is cleared at once. The list shows which chats have one.", streaming: false))
            }
            func show() {
                sync.pretend(view, for: slot)
            }
            func pause(_ milliseconds: Int) async {
                try? await Task.sleep(for: .milliseconds(milliseconds))
            }
            func chat(_ change: (inout RemoteChat) -> Void) {
                var chats = sync.state.chats
                guard let i = chats.firstIndex(where: { $0.slot == slot }) else { return }
                change(&chats[i])
                sync.apply(.pushed(.chats(.init(chats: chats))))
                sync.flush()
            }
            func reply(_ text: String, _ parts: [ReplyPart]?, streaming: Bool = true) {
                view.items[view.items.count - 1] = .assistant(AssistantItem(id: "w-a", text: text, streaming: streaming, parts: parts))
                show()
            }
            chat { $0.status = .idle; $0.title = "Writing" }
            show()
            await pause(1200)
            view.items.append(.user(UserItem(id: "w-u", text: "Show me both ways, side by side.", at: nil, sentBy: nil)))
            show()
            chat { $0.status = .working }
            await pause(500)
            view.items.append(.assistant(AssistantItem(id: "w-a", text: "", streaming: true)))
            let said = sample.said + "\n\n"
            var soFar = ""
            for word in said.split(separator: " ", omittingEmptySubsequences: false) {
                soFar += (soFar.isEmpty ? "" : " ") + word
                reply(soFar, nil)
                await pause(35)
            }
            let lines = sample.source.components(separatedBy: "\n")
            for step in 1 ... 10 {
                let half = lines.prefix(max(1, lines.count * step / 11)).joined(separator: "\n")
                reply(said, [ReplyPart(text: said), ReplyPart(text: "", widget: Widget(done: false, source: half, title: sample.title))])
                if step == 4, Fixture.at == "motion-widget-up" { scrollUp() }
                await pause(220)
            }
            let words = sample.words + "\n\n"
            let parts = [ReplyPart(text: said), ReplyPart(text: words, widget: Widget(done: true, source: sample.source, title: sample.title))]
            var text = said + words
            chat { $0.title = "Ready" }
            reply(text, parts)
            await pause(1200)
            for word in "Saving when you pause is the one I would take.".split(separator: " ") {
                text += word + " "
                reply(text, parts)
                await pause(60)
            }
            await pause(500)
            reply(text, parts, streaming: false)
            view.items.append(.turn(TurnItem(id: "w-t", isError: false, result: "ok", durationMs: 6000)))
            show()
            chat { $0.status = .idle }
        }
    }
#endif
