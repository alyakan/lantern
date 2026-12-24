import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// What New chat opens with: empty, or a start's words given back (Edit message) in its project.
struct NewChatDraft: Identifiable {
    let id = UUID()
    var text = ""
    var project: String?
}

/// A new chat: its project at the top, the words large, and one line over the keyboard: what it runs on, Ask or Auto, and Send. The
/// project follows the words until one is picked by hand. Sent, the sheet goes and the chat's page opens at once, starting.
struct NewChatSheet: View {
    let draft: NewChatDraft
    /// The start's id, once it is asked of the Mac: its page opens.
    let started: (String) -> Void
    #if DEBUG
        /// The Mac's answers, for a test that has no Mac to ask.
        var stand: (projects: [RemoteProject], controls: Controls)? = nil
    #endif
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    /// Long pastes taken out of the box and held over the keyboard, not sent yet.
    @State private var held: [String] = []
    /// The draft's words going in on appear are not a paste, so the change that carries them is skipped once.
    @State private var restored = false
    @State private var project: ProjectChoice?
    @State private var guessed = false
    @State private var byHand = false
    @State private var projects: [ProjectChoice]?
    @State private var problem: String?
    @State private var controls: Controls?
    @State private var picks = NewChatPicks()
    @State private var asks = 0
    @FocusState private var focused: Bool
    /// What it runs on is being chosen.
    @State private var choosing = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize
    /// A phone on its side: over the keyboard there is room for the words only, so the line of buttons goes up beside the title.
    @Environment(\.verticalSizeClass) private var verticalSize
    private var onItsSide: Bool { verticalSize == .compact }

    /// The choices come up as a sheet on a phone, and from their button on an iPad.
    private let onPad = UIDevice.current.userInterfaceIdiom == .pad

    private static let featureNames = ["controls", "newchatmodel", "workflow", "accounts"]

    private var features: Set<String> {
        #if DEBUG
            if stand != nil { return Set(Self.featureNames) }
            if Fixture.requested != nil { return Fixture.at?.hasSuffix("-old") == true ? ["controls"] : Set(Self.featureNames) }
        #endif
        return Set(Self.featureNames.filter { model.sync.has($0) })
    }

    private var ready: Bool { project != nil && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !held.isEmpty) }

    var body: some View {
        let start = newChatStart(picks, controls: controls, project: project?.id, features: features)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    noProject
                    TextField(placeholder, text: $text, axis: .vertical)
                        .font(.lantern(.title))
                        .foregroundStyle(theme.ink)
                        .lineLimit((onItsSide ? 1 : textSize.isAccessibilitySize ? 2 : 4) ... 40)
                        .focused($focused)
                        .accessibilityLabel("What to start with")
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
            }
            .scrollDismissesKeyboard(.never)
            .scrollBounceBehavior(.basedOnSize)
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                if let projects, !projects.isEmpty {
                    ToolbarItem(placement: .principal) { projectMenu(projects) }
                }
                if onItsSide {
                    ToolbarItem(placement: .topBarTrailing) { line(start).dynamicTypeSize(...DynamicTypeSize.xxLarge) }
                        .sharedBackgroundVisibility(.hidden)
                }
            }
            // A bar, so the words fade out under it instead of running between its buttons.
            .safeAreaBar(edge: .bottom, spacing: 0) { tools(start) }
        }
        .sheet(isPresented: opened(onPad: false), onDismiss: { focused = true }) { runsOnSheet }
        .task(id: asks) { await load() }
        .onAppear {
            if !draft.text.isEmpty { restored = true }
            text = draft.text
            picks.permissions = model.newChat.permissions
            focused = true
        }
        .onChange(of: verticalSize) {
            // Turned with the keyboard up, iOS tells SwiftUI a place for it from the other way round, and the buttons stay stuck
            // over the words. Put away and brought back, it is told the right one.
            guard focused else { return }
            focused = false
            Task {
                // Once the turn is over: before that it is measured wrong again, and the words scroll away.
                try? await Task.sleep(for: .milliseconds(450))
                focused = true
            }
        }
        .onChange(of: choosing) { _, now in
            // An iPad's popover closed: back to the words (the sheet says so itself, once it has gone).
            if !now, onPad { focused = true }
        }
        .onChange(of: text) { old, now in
            if restored {
                restored = false
            } else if let part = pastedPart(old, now) {
                // A long paste is taken out of the box and held over the keyboard.
                held.append(part.pasted)
                text = part.rest
                return
            }
            guard !byHand, let projects else { return }
            settle(now, projects)
        }
    }

    private var placeholder: String { newChatPlaceholder(picks, controls: controls, project: project?.id) }

    private var calm: Animation? { reduceMotion ? nil : .smooth(duration: 0.25) }

    // MARK: What it runs on

    private var panel: NewChatPanel { newChatPanel(picks, controls: controls, project: project?.id, features: features) }

    private var controlled: Bool { features.contains("controls") && controls != nil }
    private var hasCards: Bool { controlled && features.contains("workflow") }

    private func opened(onPad wanted: Bool) -> Binding<Bool> {
        Binding(get: { choosing && onPad == wanted }, set: { if !$0 { choosing = false } })
    }

    private var runsOnSheet: some View {
        let start = newChatStart(picks, controls: controls, project: project?.id, features: features)
        let preset = panel.presets.first(where: \.selected)?.title
        return RunsOnSheet(panel: panel, workflow: hasCards ? $picks.workflow : nil,
                           further: [start.besides, preset].compactMap { $0 }.joined(separator: " · ")) { pick in
            withAnimation(calm) { picks = picks.choosing(pick, controls: controls, project: project?.id) }
        }
        .themed()
    }

    // MARK: Over the words

    /// Where it starts, in the title's place.
    private func projectMenu(_ projects: [ProjectChoice]) -> some View {
        Menu {
            Picker("Project", selection: Binding(get: { project?.id ?? "" }, set: { id in
                project = projects.first { $0.id == id }
                guessed = false
                byHand = true
            })) {
                ForEach(projects, id: \.id) { p in Text(p.name).tag(p.id) }
            }
            .pickerStyle(.inline)
        } label: {
            VStack(spacing: 1) {
                // Guessed from the words, it says so, so a wrong guess is seen before it is sent.
                Text(guessed ? "Sounds like" : "New chat in").font(.lantern(.caption)).foregroundStyle(theme.muted)
                HStack(spacing: 6) {
                    if let project { Circle().fill(colorOf(project.name) ?? theme.faint).frame(width: 8, height: 8) }
                    Text(project?.name ?? "Pick a project").font(.lantern(.body).weight(.semibold)).foregroundStyle(theme.ink).lineLimit(1)
                    Image(systemName: "chevron.down").font(.caption2.weight(.bold)).foregroundStyle(theme.faint)
                }
            }
            .contentTransition(.opacity)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityLabel("Project: \(project?.name ?? "none")\(guessed ? ", guessed from what you said" : "")")
    }

    /// Why there is no project to start in.
    @ViewBuilder private var noProject: some View {
        if let projects, projects.isEmpty {
            Text("No projects yet. Open a folder in Lantern on your Mac first.")
                .font(.lantern(.callout))
                .foregroundStyle(theme.muted)
        } else if let problem {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(problem).foregroundStyle(theme.del).frame(maxWidth: .infinity, alignment: .leading)
                Button("Try again") { asks += 1 }.fontWeight(.semibold).foregroundStyle(theme.accentInk)
            }
            .font(.lantern(.callout))
        }
    }

    // MARK: Over the keyboard

    private func tools(_ start: NewChatStart) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            // The held pastes and code as cards: tap one to read it all, × to take it off.
            if !held.isEmpty {
                HeldCards(held: $held, inset: 16)
            }
            if !onItsSide { line(start).padding(.horizontal, 16) }
        }
        .padding(.vertical, onItsSide && held.isEmpty ? 0 : 10)
        // It stops growing where it would leave no room for the words, as the system's own bars do.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// One line, always: the model's name gives way first.
    private func line(_ start: NewChatStart) -> some View {
        HStack(spacing: 8) {
            if controlled {
                if !panel.isEmpty || hasCards { runsOnButton(start) }
                modeMenu(start)
            }
            if !onItsSide { Spacer(minLength: 0) }
            send
        }
    }

    private func runsOnButton(_ start: NewChatStart) -> some View {
        Button { choosing = true } label: {
            HStack(spacing: 6) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(start.short).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink)
                    if let besides = start.besides {
                        Text(besides).font(.lantern(.caption)).foregroundStyle(theme.accentInk)
                    }
                }
                .lineLimit(1)
                Image(systemName: "chevron.up").font(.caption2.weight(.bold)).foregroundStyle(theme.faint)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .glassEffect(theme.overChat.interactive(), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .popover(isPresented: opened(onPad: true), arrowEdge: .bottom) { runsOnSheet.presentationCompactAdaptation(.popover) }
        .accessibilityLabel("Runs on: \(start.modelLabel)")
        .accessibilityHint("Chooses the agent and the model")
    }

    /// Ask or Auto, each saying what it means where it is chosen; where Auto can't be had, why.
    private func modeMenu(_ start: NewChatStart) -> some View {
        let auto = start.choice.permissions == .auto
        return Menu {
            mode("Ask", "It asks you before it runs anything", "hand.raised", on: !auto) { picks.permissions = .ask }
            mode("Auto", start.note == autoOffNote ? "Off for phones in your Mac's Settings" : start.note ?? "Most actions run without asking", "bolt.shield", on: auto) { picks.permissions = .auto }
                .disabled(start.note != nil)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: auto ? "bolt.shield" : "hand.raised").font(.system(size: 15, weight: .semibold))
                if !textSize.isAccessibilitySize { Text(auto ? "Auto" : "Ask").font(.lantern(.callout).weight(.semibold)) }
            }
            .foregroundStyle(auto ? theme.accentInk : theme.ink)
            .fixedSize()
            .padding(.horizontal, 14)
            .frame(minWidth: 44, minHeight: 44)
            .glassEffect(theme.overChat.interactive(), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: picks.permissions)
        .accessibilityLabel("Permissions: \(auto ? "Auto" : "Ask")")
    }

    private func mode(_ name: String, _ meaning: String, _ icon: String, on: Bool, choose: @escaping () -> Void) -> some View {
        Toggle(isOn: Binding(get: { on }, set: { _ in choose() })) {
            Text(name)
            Text(meaning)
            Image(systemName: icon)
        }
    }

    private var send: some View {
        Button(action: go) {
            Image(systemName: "arrow.up")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(ready ? theme.onAccent : theme.faint)
                .frame(width: 44, height: 44)
                .background(ready ? theme.accent : theme.raised, in: Circle())
        }
        .disabled(!ready)
        .keyboardShortcut(.return, modifiers: .command)
        .accessibilityLabel("Start the chat")
        .sensoryFeedback(.impact(weight: .light), trigger: ready)
        .animation(.snappy(duration: 0.22), value: ready)
    }

    private func colorOf(_ name: String) -> Color? {
        model.sync.state.chats.first { $0.project == name }?.projectColor.map { Color(hex: $0) }
    }

    // MARK: Doing it

    private func settle(_ words: String, _ projects: [ProjectChoice]) {
        guard let guess = guessProject(words, projects, last: model.newChat.lastProject) else { return }
        if guess.project != project || guess.guessed != guessed {
            withAnimation(.smooth(duration: 0.2)) {
                project = guess.project
                guessed = guess.guessed
            }
        }
    }

    private func go() {
        guard ready, let project else { return }
        let start = newChatStart(picks, controls: controls, project: project.id, features: features)
        let c = start.choice
        let id = UUID().uuidString.lowercased()
        // What goes out: what was pasted first, then what was typed.
        let words = messageWith(held: held, text: text)
        model.sync.startChat(id: id, project: project.id, projectName: project.name, text: words,
                             choice: NewChatChoice(permissions: c.permissions, preset: c.preset, workflow: c.workflow, provider: c.provider,
                                                   model: c.model, effort: c.effort, account: c.account))
        model.newChat.lastProject = project.id
        if start.note == nil { model.newChat.permissions = picks.permissions }
        dismiss()
        started(id)
    }

    private func load() async {
        problem = nil
        let list: [RemoteProject]
        #if DEBUG
            if let stand {
                controls = stand.controls
                finish(stand.projects)
                return
            }
            if Fixture.requested != nil {
                controls = Fixture.newChatControls
                list = Fixture.projects
                finish(list)
                stage()
                return
            }
        #endif
        do { list = try await model.sync.projects() } catch {
            problem = error.localizedDescription
            return
        }
        controls = try? await model.sync.controls()
        finish(list)
    }

    #if DEBUG
        /// `-fixture newchat -at runs` (the choices open), `runs-effort`, `runs-codex`, `runs-preset`, `runs-other` (Claude
        /// chosen on a project that runs elsewhere), `runs-old` (an older Mac), `runs-few` (two agents) `runs-more` (the
        /// page further) and `closed-long` (the longest names); `closed-…` leaves them shut.
        private func stage() {
            guard let at = Fixture.at, at.hasPrefix("runs") || at.hasPrefix("closed") else { return }
            let picked: [NewChatPick] = switch at.split(separator: "-").dropFirst().first.map(String.init) {
            case "effort": [.model("claude-sonnet-5-6"), .effort("xhigh"), .account("work")]
            case "codex": [.agent("codex")]
            case "preset": [.preset("max")]
            case "other": [.agent("claude")]
            default: []
            }
            if at.contains("long") {
                picks = picks.choosing(.model("claude-opus-5-6-1m"), controls: controls, project: project?.id).choosing(.effort("xhigh"), controls: controls, project: project?.id)
                    .choosing(.account("personal"), controls: controls, project: project?.id)
            }
            if at.contains("effort") || at.contains("long") { picks.workflow = .steps }
            for pick in picked { picks = picks.choosing(pick, controls: controls, project: project?.id) }
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                text = "Fix the flaky sign-in test in fuelfox and say why it failed"
                if at.hasPrefix("closed") { return }
                choosing = true
            }
        }
    #endif

    private func finish(_ list: [RemoteProject]) {
        let sorted = list.map { ProjectChoice(id: $0.id, name: $0.name) }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        projects = sorted
        if let p = givenProject(draft.project, sorted) {
            project = p
            byHand = true
        } else {
            settle(text, sorted)
        }
    }
}
