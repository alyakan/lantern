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

    private static let featureNames = ["controls", "newchatmodel", "workflow", "accounts"]

    private var features: Set<String> {
        #if DEBUG
            if Fixture.requested != nil { return Set(Self.featureNames) }
        #endif
        return Set(Self.featureNames.filter { model.sync.has($0) })
    }

    private var ready: Bool { project != nil && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !held.isEmpty) }

    var body: some View {
        let start = newChatStart(picks, controls: controls, project: project?.id, features: features)
        NavigationStack {
            ScrollView {
                TextField(placeholder, text: $text, axis: .vertical)
                    .font(.lantern(.title))
                    .foregroundStyle(theme.ink)
                    .lineLimit(4 ... 40)
                    .focused($focused)
                    .padding(.horizontal, 20)
                    .padding(.top, 8)
                    .accessibilityLabel("What to start with")
            }
            .scrollDismissesKeyboard(.never)
            .navigationTitle("New chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { tools(start) }
        }
        .task(id: asks) { await load() }
        .onAppear {
            if !draft.text.isEmpty { restored = true }
            text = draft.text
            picks.permissions = model.newChat.permissions
            focused = true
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

    private var placeholder: String {
        let providers = providersOf(controls)
        if let chosen = providers.first(where: { $0.id == picks.provider }) { return "What should \(chosen.name) start with?" }
        return providers.count <= 1 || providers.allSatisfy({ $0.id == "claude" }) ? "What should Claude do?" : "What should the agent work on?"
    }

    // MARK: Over the keyboard

    private func tools(_ start: NewChatStart) -> some View {
        let controlled = features.contains("controls") && controls != nil
        return VStack(alignment: .leading, spacing: 10) {
            // The held pastes and code as cards: tap one to read it all, × to take it off.
            if !held.isEmpty {
                HeldCards(held: $held, inset: 16)
            }
            // The chips the full width, scrolling past the sheet's edge when they don't all fit.
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    projectChip
                    if controlled {
                        runsOnChip(start)
                        modeChip(start)
                        if features.contains("workflow") { flowChip }
                    }
                }
                .padding(.horizontal, 16)
            }
            HStack(alignment: .center, spacing: 14) {
                Text(note(start, controlled: controlled))
                    .font(.lantern(.footnote))
                    .foregroundStyle(saidWhy && start.note != nil ? theme.ink2 : theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .animation(.smooth(duration: 0.2), value: picks.permissions)
                send
            }
            .padding(.leading, 20)
            .padding(.trailing, 16)
        }
        .padding(.top, 10)
        .padding(.bottom, 10)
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
        let providers = providersOf(controls)
        let chosen = providers.first { $0.id == picks.provider }
        let accounts = newChatAccounts(controls, provider: picks.provider, features: features)
        let models = newChatModels(controls, provider: picks.provider, features: features)
        let picked = models.first { $0.value == picks.model }
        let presets = (chosen?.presets ?? true) ? controls?.presets ?? [] : []
        return Menu {
            if providers.count > 1 {
                Picker("Runs on", selection: Binding(get: { picks.provider }, set: { picks = picks.choosingProvider($0, controls: controls) })) {
                    Text("Project's own").tag(String?.none)
                    ForEach(providers, id: \.id) { Text($0.name).tag(Optional($0.id)) }
                }
                .pickerStyle(.inline)
            }
            if !accounts.isEmpty {
                Picker("Claude account", selection: Binding(get: { picks.account }, set: { picks.account = $0 })) {
                    Text("Default").tag(String?.none)
                    ForEach(accounts, id: \.id) { Text($0.name).tag(Optional($0.id)) }
                }
                .pickerStyle(.inline)
            }
            if !models.isEmpty {
                Section("Model") {
                    modelPicker(Array(models.prefix(6)), own: true)
                    if models.count > 6 {
                        Menu("Older models") { modelPicker(Array(models.dropFirst(6)), own: false) }
                    }
                }
            }
            if let picked, !picked.effortLevels.isEmpty {
                Picker("Effort", selection: Binding(get: { picks.effort }, set: { picks.effort = $0 })) {
                    Text("Default").tag(String?.none)
                    ForEach(picked.effortLevels, id: \.self) { Text(effortLabel($0)).tag(Optional($0)) }
                }
                .pickerStyle(.menu)
            }
            if !presets.isEmpty {
                Picker("Presets: a model for each role", selection: Binding(get: { picks.preset }, set: { picks = picks.choosingPreset($0) })) {
                    Text("None").tag(String?.none)
                    ForEach(presets, id: \.id) { Text($0.name).tag(Optional($0.id)) }
                }
                .pickerStyle(.inline)
            }
        } label: {
            Chip(icon: "gauge.with.dots.needle.67percent", dot: nil, label: start.modelLabel, menu: true)
        }
        .accessibilityLabel("Runs on: \(start.summary)")
    }

    private func modelPicker(_ models: [RemoteModel], own: Bool) -> some View {
        Picker("Model", selection: Binding(get: { picks.model }, set: { picks = picks.choosingModel($0) })) {
            if own { Text(projectRunLabel(controls, project?.id) ?? "Project's own").tag(String?.none) }
            ForEach(models, id: \.value) { Text($0.name).tag(Optional($0.value)) }
        }
        .pickerStyle(.inline)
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
            if Fixture.requested != nil {
                controls = Fixture.controls
                list = Fixture.projects
                finish(list)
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
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 6) {
            if let dot {
                Circle().fill(dot).frame(width: 8, height: 8)
            }
            if let icon {
                Image(systemName: icon).font(.system(size: 13, weight: .semibold))
            }
            Text(label).lineLimit(1)
            if menu {
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold)).foregroundStyle(theme.faint)
            }
        }
        .font(.lantern(.callout).weight(.semibold))
        .foregroundStyle(on ? theme.accentInk : theme.ink)
        .padding(.horizontal, 14)
        .frame(height: 38)
        .background(on ? theme.accentSoft : theme.surface, in: Capsule())
        .overlay(Capsule().strokeBorder(on ? theme.accent.opacity(0.5) : theme.line, lineWidth: 1))
        .contentShape(Capsule())
    }
}
