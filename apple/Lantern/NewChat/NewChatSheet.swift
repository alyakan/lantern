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

/// A new chat: the words large, and over the keyboard where it goes and what it runs on as chips, each a menu, with Send. The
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
    /// Long pastes taken out of the box and held above the chips, not sent yet.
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
    @State private var saidWhy = false
    @State private var asks = 0
    @FocusState private var focused: Bool
    /// VoiceOver goes to the choices when they open under the chips.
    @AccessibilityFocusState private var readingChoices: Bool
    /// What it runs on is being chosen.
    @State private var choosing = false
    /// The choices are up as a sheet. They stay one until closed, whatever the phone is turned to: moving them would put the
    /// sheet away, and putting it away is how they are closed.
    @State private var inSheet = false
    /// The sheet's height with the keyboard's room, which the choices take about half of.
    @State private var height: CGFloat = 700
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.verticalSizeClass) private var verticalSize

    /// Where the choices open: in the keyboard's place on a phone; from the chip on an iPad; and as a sheet of their own where
    /// neither has the room (the largest text, a phone on its side).
    private enum Place { case tray, popover, sheet }

    private var place: Place {
        if inSheet || textSize.isAccessibilitySize || verticalSize == .compact { return .sheet }
        return UIDevice.current.userInterfaceIdiom == .pad ? .popover : .tray
    }

    private func open(in place: Place) -> Binding<Bool> {
        Binding(get: { choosing && self.place == place }, set: { if !$0 { choosing = false } })
    }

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
                    TextField(placeholder, text: $text, axis: .vertical)
                        .font(.lantern(.title))
                        .foregroundStyle(theme.ink)
                        .lineLimit((textSize.isAccessibilitySize ? 2 : 4) ... 40)
                        .focused($focused)
                        .accessibilityLabel("What to start with")
                    // At the largest text it would push the words away from over the keyboard, so it scrolls with them.
                    if textSize.isAccessibilitySize { noteText(start) }
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
            }
            .scrollDismissesKeyboard(.never)
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            // A bar, so the words fade out under it instead of running between its chips.
            .safeAreaBar(edge: .bottom, spacing: 0) { tools(start) }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height + $0.safeAreaInsets.bottom } action: { height = $0 }
        .sheet(isPresented: open(in: .sheet), onDismiss: { (inSheet, focused) = (false, true) }) {
            choicesSheet.themed().onAppear { inSheet = true }
        }
        .task(id: asks) { await load() }
        .onAppear {
            if !draft.text.isEmpty { restored = true }
            text = draft.text
            picks.permissions = model.newChat.permissions
            focused = true
        }
        .onChange(of: focused) { _, now in
            // Back to the words: the tray gives its place to the keyboard.
            if now, choosing, place == .tray { withAnimation(calm) { choosing = false } }
        }
        .onChange(of: choosing) { _, now in
            // Done, however it was done: the words and the keyboard are there as they were left.
            if !now { focused = true }
        }
        .onChange(of: text) { old, now in
            // The draft's words going in on appear are not a paste, so that one change is skipped.
            if restored {
                restored = false
            } else if let part = pastedPart(old, now) {
                // A long paste is taken out of the box and held above the chips.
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

    private var choices: some View {
        RunsOnChoices(panel: panel) { pick in
            withAnimation(calm) { picks = picks.choosing(pick, controls: controls, project: project?.id) }
        }
    }

    private var choicesSheet: some View {
        NavigationStack {
            ScrollView {
                choices.padding(.horizontal, 16).padding(.vertical, 8)
            }
            .navigationTitle("Runs on")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { done }
            }
        }
        .presentationDetents([.large])
    }

    private var done: some View {
        Button { withAnimation(calm) { choosing = false } } label: {
            Text("Done")
                .font(.lantern(.body).weight(.semibold))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
    }

    private var choicesHeader: some View {
        HStack {
            Text("Runs on")
                .font(.lantern(.body).weight(.semibold))
                .foregroundStyle(theme.ink)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($readingChoices)
            Spacer()
            done
                .buttonStyle(.plain)
                .foregroundStyle(theme.accentInk)
        }
        .padding(.horizontal, 20)
    }

    /// The choices where the keyboard was, under the chips, so the chip that says what will run stays in sight.
    private var tray: some View {
        VStack(spacing: 4) {
            Divider()
            choicesHeader
            ScrollView {
                choices.padding(.horizontal, 16).padding(.bottom, 16)
            }
        }
        .frame(height: min(460, height * 0.53))
        .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
        .onAppear { readingChoices = true }
        .accessibilityAction(.escape) { withAnimation(calm) { choosing = false } }
    }

    /// The same from the chip, on an iPad.
    private var popover: some View {
        VStack(spacing: 4) {
            choicesHeader.padding(.top, 8)
            ViewThatFits(in: .vertical) {
                choices.padding(16)
                ScrollView { choices.padding(16) }
            }
        }
        .frame(width: 380)
        .frame(maxHeight: 600)
    }

    // MARK: Over the keyboard

    private func tools(_ start: NewChatStart) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            // The held pastes and code as cards: tap one to read it all, × to take it off.
            if !held.isEmpty {
                HeldCards(held: $held, inset: 16)
            }
            if textSize.isAccessibilitySize {
                // What will run on a line of its own, then one line of chips that scrolls, with Send beside it: all of them
                // stacked would take the whole screen.
                if hasRunsOn { runsOnChip(start).padding(.horizontal, 16) }
                HStack(spacing: 8) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) { chips(start) }
                            .padding(.leading, 16)
                    }
                    send.padding(.trailing, 16)
                }
            } else {
                // All in sight, onto a second line when they don't fit one.
                FlowLayout(spacing: 8) { chips(start) }
                    .padding(.horizontal, 16)
                HStack(alignment: .center, spacing: 14) {
                    noteText(start)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    send
                }
                .padding(.leading, 20)
                .padding(.trailing, 16)
            }
            if choosing, place == .tray { tray }
        }
        .padding(.top, 10)
        .padding(.bottom, choosing && place == .tray ? 0 : 10)
        // The bar over the keyboard stops growing where it would leave no room for the words, as the system's own bars do.
        .dynamicTypeSize(...DynamicTypeSize.accessibility3)
    }

    private var controlled: Bool { features.contains("controls") && controls != nil }
    /// There is something to choose about what it runs on.
    private var hasRunsOn: Bool { controlled && !panel.isEmpty }

    @ViewBuilder private func chips(_ start: NewChatStart) -> some View {
        projectChip
        if controlled {
            modeChip(start)
            if features.contains("workflow") { flowChip }
        }
        // Last: its words are the longest and change as choices are made, so it takes the next line without moving the others.
        if hasRunsOn, !textSize.isAccessibilitySize { runsOnChip(start) }
    }

    private func noteText(_ start: NewChatStart) -> some View {
        Text(note(start, controlled: controlled))
            .font(.lantern(.footnote))
            .foregroundStyle(saidWhy && start.note != nil ? theme.ink2 : theme.muted)
            .fixedSize(horizontal: false, vertical: true)
            .animation(.smooth(duration: 0.2), value: picks.permissions)
    }

    /// Under the words: why Auto can't be had (once asked), else what Ask or Auto means for this chat.
    private func note(_ start: NewChatStart, controlled: Bool) -> String {
        if controlled, saidWhy, let why = start.note { return why }
        let mode = controlled ? (start.choice.permissions ?? .ask) : .ask
        return mode == .auto
            ? "It starts on Auto: a classifier approves most actions, so the agent rarely asks. Its questions come to this \(thisDevice)."
            : "It starts on Ask: the agent asks you before it runs anything, and its questions come to this \(thisDevice)."
    }

    @ViewBuilder private var projectChip: some View {
        if let projects, !projects.isEmpty {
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
                Chip(icon: guessed ? "sparkles" : nil, dot: project.map { colorOf($0.name) ?? theme.faint }, label: project?.name ?? "Pick a project", menu: true)
            }
            .accessibilityLabel("Project: \(project?.name ?? "none")\(guessed ? ", guessed from what you said" : "")")
        } else if let projects, projects.isEmpty {
            Text("No projects yet. Open a folder in Lantern on your Mac first.")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
                .frame(maxWidth: 260, alignment: .leading)
        } else if let problem {
            HStack(spacing: 8) {
                Text(problem).font(.lantern(.footnote)).foregroundStyle(theme.del).lineLimit(2).frame(maxWidth: 200, alignment: .leading)
                Button("Try again") { asks += 1 }.font(.lantern(.footnote).weight(.semibold)).foregroundStyle(theme.accentInk)
            }
        } else {
            Chip(icon: nil, dot: nil, label: "Projects…", menu: false)
                .redacted(reason: .placeholder)
                .accessibilityLabel("Looking at your projects")
        }
    }

    private func runsOnChip(_ start: NewChatStart) -> some View {
        Button {
            if place == .tray, !choosing { focused = false }
            withAnimation(calm) { choosing.toggle() }
        } label: {
            Chip(icon: nil, dot: nil, label: start.modelLabel, menu: true, on: choosing, open: choosing)
        }
        .buttonStyle(.plain)
        .popover(isPresented: open(in: .popover), arrowEdge: .bottom) {
            popover.presentationCompactAdaptation(.popover).themed()
        }
        .accessibilityLabel("Runs on: \(start.modelLabel)")
        .accessibilityHint("Chooses the agent and the model")
    }

    private func modeChip(_ start: NewChatStart) -> some View {
        let mode = start.choice.permissions ?? .ask
        return Button {
            withAnimation(.smooth(duration: 0.2)) {
                saidWhy = true
                // Where Auto can't be had, a tap says why instead (over the chips).
                guard start.note == nil else { return }
                picks.permissions = picks.permissions == .ask ? .auto : .ask
            }
        } label: {
            Chip(icon: mode == .auto ? "bolt.shield" : "hand.raised", dot: nil, label: mode == .auto ? "Auto" : "Ask", menu: false, on: mode == .auto)
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: picks.permissions)
        .accessibilityLabel("Permissions: \(mode == .auto ? "Auto" : "Ask")")
        .accessibilityHint(start.note != nil ? "Says why Auto can't be chosen" : mode == .ask ? "Switches to Auto" : "Switches to Ask")
    }

    private var flowChip: some View {
        Button {
            withAnimation(.smooth(duration: 0.2)) { picks.workflow = picks.workflow == .chat ? .steps : .chat }
        } label: {
            Chip(icon: picks.workflow == .steps ? "rectangle.stack" : "bubble.left", dot: nil, label: picks.workflow == .steps ? "Cards" : "Chat", menu: false, on: picks.workflow == .steps)
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: picks.workflow)
        .accessibilityLabel("How it works: \(picks.workflow == .steps ? "Cards" : "Chat")")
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
        /// chosen on a project that runs elsewhere), `runs-old` (an older Mac) and `runs-many`; `closed-…` leaves them shut.
        private func stage() {
            guard let at = Fixture.at, at.hasPrefix("runs") || at.hasPrefix("closed") else { return }
            let picked: [NewChatPick] = switch at.split(separator: "-").dropFirst().first.map(String.init) {
            case "effort": [.model("claude-opus-5-5"), .effort("high")]
            case "codex": [.agent("codex")]
            case "preset": [.preset("max")]
            case "other": [.agent("claude")]
            default: []
            }
            for pick in picked { picks = picks.choosing(pick, controls: controls, project: project?.id) }
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                text = "Fix the flaky sign-in test in fuelfox and say why it failed"
                if at.hasPrefix("closed") { return }
                if place == .tray { focused = false }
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

/// A chip over the keyboard: what it is, and a chevron when it opens a menu. Saffron when it is switched on (Auto, Cards).
private struct Chip: View {
    let icon: String?
    let dot: Color?
    let label: String
    let menu: Bool
    var on = false
    /// Its choices are showing: the chevron turns over.
    var open = false
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        HStack(spacing: 6) {
            if let dot {
                Circle().fill(dot).frame(width: 8, height: 8)
            }
            if let icon {
                Image(systemName: icon).font(.system(size: 13, weight: .semibold))
            }
            Text(label).lineLimit(textSize.isAccessibilitySize ? 2 : 1)
            if menu {
                Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2.weight(.bold)).foregroundStyle(theme.faint)
            }
        }
        .font(.lantern(.callout).weight(.semibold))
        .foregroundStyle(on ? theme.accentInk : theme.ink)
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .frame(minHeight: 38)
        .background(on ? theme.accentSoft : theme.surface, in: Capsule())
        .overlay(Capsule().strokeBorder(on ? theme.accent.opacity(0.5) : theme.line, lineWidth: 1))
        // 44 to the finger, drawn no taller.
        .padding(.vertical, 3)
        .contentShape(Rectangle())
        .padding(.vertical, -3)
    }
}
