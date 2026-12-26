import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// A chat's settings: the chat at the top, how it runs (Ask or Auto, Chat or Cards), what it runs on (the account, provider,
/// model and its presets, effort), its name, and closing it. A choice changes in place and the sheet stays up: what is switching
/// says so until the chat does, and a refusal is said here.
struct ChatSettingsView: View {
    let slot: String
    /// The chat was closed on the Mac: the screen behind has nothing to show any more.
    var onClosed: () -> Void = {}
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var controls: Controls?
    @State private var loaded = false
    @State private var configuration: ConversationConfiguration?
    /// The provider's settings are still being asked of the Mac: their rows are held.
    @State private var configuring = false
    /// The chat was asleep when this opened, and is being woken so that it can be changed.
    @State private var waking = false
    @State private var switching: SettingSwitch?
    @State private var problem: String?
    /// A change to a working chat, waiting on "now or when it finishes".
    @State private var asking: Asked?
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var closing = false

    /// How long "Switching…" waits for the chat to say it changed before it gives up and says so.
    private static let switchWait: Duration = .seconds(20)
    private static let featureNames = ["conversation", "close", "teamclose", "workflow", "switchbusy", "accounts", "threadaccounts", "rename"]

    struct Asked {
        let go: (RemoteWhen?) -> Void
    }

    var body: some View {
        let chat = model.sync.state.chats.first { $0.slot == slot }
        NavigationStack {
            Group {
                if let chat {
                    form(chat)
                } else {
                    ContentUnavailableView("This chat has closed", systemImage: "bubble.left.and.bubble.right")
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Chat settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .task { await load() }
        .onChange(of: chat) { _, now in
            if let s = switching, let now, switched(s, chat: now) { switching = nil }
        }
        // It woke after this gave up on it (a busy Mac takes longer): what it runs on is asked for again.
        .onChange(of: chat?.status) { was, now in
            guard was == .asleep, let now, now != .asleep, loaded, configuration == nil, !configuring else { return }
            problem = nil
            Task { await configureRows() }
        }
        .task(id: switching?.to) {
            guard switching != nil else { return }
            try? await Task.sleep(for: Self.switchWait)
            guard !Task.isCancelled, switching != nil, chat?.pending == nil else { return }
            switching = nil
            problem = "It didn't change. Look at Lantern on your Mac."
        }
        .confirmationDialog("Change it now?", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible) {
            Button("Apply now") { asking?.go(.now) }
            Button("When it finishes") { asking?.go(.finished) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("\(chat?.provider ?? "Claude") is working. Apply now stops its turn, changes this, and tells it to carry on where it left off. Or change it once it finishes.")
        }
        .alert("Rename this chat", isPresented: $renaming) {
            TextField("Name", text: $newTitle)
            Button("Rename") { rename() }
            Button("Cancel", role: .cancel) {}
        }
        .sheet(isPresented: $closing) {
            if let chat {
                CloseChatSheet(closing: Closing(slot: slot, title: chat.title ?? "this chat", team: teamKindOf(chat, in: model.sync.state.chats),
                                                busy: chat.status == .working || chat.status == .needsYou)) {
                    dismiss()
                    onClosed()
                }
            }
        }
    }

    private var features: Set<String> {
        #if DEBUG
            if Fixture.requested != nil { return Set(Self.featureNames) }
        #endif
        return Set(Self.featureNames.filter { model.sync.has($0) })
    }

    @ViewBuilder
    private func form(_ chat: RemoteChat) -> some View {
        let sheet = chatSettingsSheet(chat: chat, chats: model.sync.state.chats, controls: controls, configuration: configuration, features: features)
        let busy = chat.status == .working || chat.status == .needsYou
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                head(chat, sheet: sheet)
                if let note = sheet.pendingNote { noteCard(note, alert: false) }
                if let why = problem ?? (waking ? "Waking this chat so you can change it…" : sheet.off) { noteCard(why, alert: problem != nil) }
                if !loaded {
                    ProgressView().tint(theme.muted).frame(maxWidth: .infinity).padding(.vertical, 16)
                } else {
                    SettingsGroup(label: "How it runs") {
                        choiceRow("Permissions", .mode, sheet.modes, value: chat.permissions?.rawValue ?? "ask", chat: chat, quiet: sheet.off) { pick(.mode, $0, chat) }
                        if !sheet.workflows.isEmpty {
                            choiceRow("Workflow", .workflow, sheet.workflows, value: chat.workflow?.rawValue ?? "chat", chat: chat, quiet: sheet.off) { pick(.workflow, $0, chat) }
                        }
                    }
                    runsOn(chat, sheet: sheet)
                    usage(chat)
                }
                if sheet.canClose {
                    let team = teamKindOf(chat, in: model.sync.state.chats)
                    FootAction(title: team == .agent ? "Close this thread" : team == .lead ? "Close this chat and its threads" : "Close this chat",
                               note: busy && team == nil ? "The agent is busy in this chat. Stop it first, then close it."
                                   : team == .agent ? "It stops, and its worktree and branch are removed. The chat that started it is told."
                                   : team == .lead ? "The chat and its threads close on your Mac too."
                                   : "It closes on your Mac too.",
                               disabled: busy && team == nil) { closing = true }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 20)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .animation(.calm(.smooth(duration: 0.25)), value: loaded)
    }

    /// A note over the settings (a change waiting, a refusal, why nothing can change now): a quiet card, red for a refusal.
    private func noteCard(_ text: String, alert: Bool) -> some View {
        Text(text)
            .font(.lantern(.callout))
            .foregroundStyle(alert ? theme.del : theme.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 12)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .sheetCard()
    }

    /// The limits of what the chat runs on (its provider, or its Claude account), the tightest first.
    private func usage(_ chat: RemoteChat) -> some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let now = Int(context.date.timeIntervalSince1970 * 1000)
            let s = model.sync.state
            let windows = currentUsageWindows(chatUsage(provider: chat.provider, account: chat.account, plan: s.plan, providers: s.providerUsage), now: now)
            let first = tightestOf(windows, now: now)
            VStack(alignment: .leading, spacing: 8) {
                Eyebrow("Usage")
                VStack(alignment: .leading, spacing: 12) {
                    if windows.isEmpty {
                        Text("\(chat.provider ?? "Claude") · Shows once a chat runs on it")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.muted)
                    } else {
                        ForEach(windows.sorted { a, _ in a == first }, id: \.label) { w in LimitRow(view: windowOf(w, now: now)) }
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .sheetCard()
            }
        }
    }

    /// The chat's name large, what it runs on in pills under it, and a pencil to rename it.
    private func head(_ chat: RemoteChat, sheet: ChatSettingsSheet) -> some View {
        let account = chat.provider == nil ? accountName(controls, chat.account) : nil
        let model = configuration?.model.map { modelWords($0, controls: controls, provider: chat.provider ?? configuration?.provider) } ?? chat.preset.map { presetName(controls, $0) }
        let facts = [chat.provider ?? "Claude", account, model].compactMap { $0 }
        return HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                Text(chat.title?.trimmingCharacters(in: .whitespaces).isEmpty == false ? chat.title! : "This chat")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(2)
                FlowPills(project: chat.project, color: chat.projectColor, facts: facts)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            if sheet.canRename {
                Button {
                    newTitle = chat.title ?? ""
                    renaming = true
                } label: {
                    Image(systemName: "pencil")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.ink2)
                        .frame(width: 34, height: 34)
                        .background(theme.raised, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Rename")
            }
        }
        .padding(.top, 6)
        .padding(.horizontal, 4)
    }

    @ViewBuilder
    private func runsOn(_ chat: RemoteChat, sheet: ChatSettingsSheet) -> some View {
        let presetSelected = settingRow(.preset, choices: sheet.presets, value: chat.preset ?? "", chat: chat, switching: switching)
        let presetOn = !presetSelected.selected.isEmpty && presetSelected.selected != "default"
        let presetNow = sheet.presets.first { $0.value == presetSelected.selected }
        let accountRow = settingRow(.account, choices: sheet.accounts, value: chat.account ?? "", chat: chat, switching: switching)
        SettingsGroup(label: "What it runs on") {
            if configuring {
                held("Provider")
                held("Model")
            }
            if !sheet.accounts.isEmpty {
                MenuRow(title: "Account", value: accountRow.value, detail: sheet.accountOff ?? accountMoveNote,
                        choices: sheet.accounts.map { var a = $0; a.off = sheet.accountOff; return a }, selected: accountRow.selected,
                        disabled: sheet.accountOff != nil || accountRow.busy) { moveTo($0, chat) }
            }
            if let configuration, !sheet.providers.isEmpty {
                MenuRow(title: "Provider", value: providerName(controls, configuration.provider), detail: nil, choices: sheet.providers,
                        selected: configuration.provider, disabled: sheet.off != nil) { p in
                    if p != configuration.provider { configure(["provider": .string(p)], chat) }
                }
            }
            if let configuration, !sheet.models.isEmpty {
                let value = presetSelected.busy ? "Switching…" : [configuration.model.map { m in sheet.models.first { $0.value == m }?.label ?? modelWords(m, controls: controls, provider: chat.provider ?? configuration.provider) } ?? "Provider default", presetOn ? presetNow?.label : nil].compactMap { $0 }.joined(separator: " · ")
                MenuRow(title: "Model", value: value, detail: presetOn ? presetNow?.hint : nil, choices: Array(sheet.models.prefix(6)),
                        selected: configuration.model ?? "", disabled: sheet.off != nil || presetSelected.busy,
                        more: Array(sheet.models.dropFirst(6)),
                        section: sheet.presets.isEmpty ? nil : .init(title: "Presets: a model for each role", choices: sheet.presets, selected: presetSelected.selected) { pick(.preset, $0, chat) }) { m in
                    if m != (configuration.model ?? "") { configure(["model": m.isEmpty ? .null : .string(m)], chat) }
                }
            } else if !sheet.presets.isEmpty, !configuring {
                MenuRow(title: "Preset", value: presetSelected.value, detail: presetNow?.hint, choices: sheet.presets, selected: presetSelected.selected,
                        disabled: sheet.off != nil || presetSelected.busy) { pick(.preset, $0, chat) }
            }
            if let configuration, !sheet.efforts.isEmpty {
                let now = configuration.effort ?? ""
                MenuRow(title: "Effort", value: sheet.efforts.first { $0.value == now }?.label ?? "Default", detail: nil, choices: sheet.efforts,
                        selected: now, disabled: sheet.off != nil) { e in
                    if e != now { configure(["effort": .string(e)], chat) }
                }
            }
        }
    }

    private func held(_ title: String) -> some View {
        HStack {
            Text(title).foregroundStyle(theme.ink)
            Spacer()
            ProgressView().controlSize(.small).tint(theme.muted)
        }
        .font(.lantern(.body))
        .settingsRow()
    }

    private func choiceRow(_ title: String, _ kind: SettingKind, _ choices: [SettingChoice], value: String, chat: RemoteChat, quiet: String?, pick: @escaping (String) -> Void) -> some View {
        let row = settingRow(kind, choices: choices, value: value, chat: chat, switching: switching, quiet: quiet)
        return MenuRow(title: title, value: row.value, detail: row.detail, choices: choices, selected: row.selected,
                       disabled: row.busy || (quiet != nil && choices.allSatisfy { $0.off != nil }), pick: pick)
    }

    // MARK: Changing it

    /// A change to a working chat asks first: stop it and change it now, or once it finishes. Any other goes at once.
    private func ask(_ chat: RemoteChat, _ go: @escaping (RemoteWhen?) -> Void) {
        let sheet = chatSettingsSheet(chat: chat, chats: model.sync.state.chats, controls: controls, configuration: configuration, features: features)
        if sheet.asksWhen { asking = Asked(go: go) } else { go(nil) }
    }

    private func pick(_ kind: SettingKind, _ to: String, _ chat: RemoteChat) {
        let now: String? = switch kind {
        case .mode: chat.permissions?.rawValue
        case .workflow: chat.workflow?.rawValue
        case .preset: chat.preset
        case .account: chat.account ?? ""
        }
        guard to != now else { return }
        ask(chat) { when in
            // Held for later, the Mac says what waits (the chat's pending): nothing is late.
            if when != .finished { switching = SettingSwitch(kind: kind, to: to) }
            problem = nil
            Task {
                do {
                    switch kind {
                    case .mode: try await model.sync.setPermissions(slot, RemotePermissions(rawValue: to), when: when)
                    case .workflow: try await model.sync.setWorkflow(slot, RemoteWorkflow(rawValue: to), when: when)
                    case .preset: try await model.sync.setPreset(slot, to, when: when)
                    case .account: break
                    }
                } catch {
                    switching = nil
                    problem = error.localizedDescription
                }
            }
        }
    }

    /// Moves the chat to another Claude account; only while it is idle (a move is never held for later).
    private func moveTo(_ to: String, _ chat: RemoteChat) {
        guard to != (chat.account ?? "") else { return }
        switching = SettingSwitch(kind: .account, to: to)
        problem = nil
        Task {
            do { try await model.sync.setAccount(slot, to.isEmpty ? nil : to) } catch {
                switching = nil
                problem = error.localizedDescription
            }
        }
    }

    private func configure(_ change: [String: JSONValue], _ chat: RemoteChat) {
        ask(chat) { when in
            problem = nil
            Task {
                do { configuration = try await model.sync.conversationSettings(slot, change: .object(change), when: when) } catch {
                    problem = error.localizedDescription
                }
            }
        }
    }

    private func rename() {
        let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        Task {
            do { try await model.sync.rename(slot, title) } catch { problem = error.localizedDescription }
        }
    }

    // MARK: Loading

    private func load() async {
        #if DEBUG
            if Fixture.requested != nil {
                controls = Fixture.controls
                loaded = true
                // `-at asleep`: held while the chat wakes.
                if Fixture.at == "asleep" { (waking, configuring) = (true, true) } else { configuration = Fixture.configuration }
                return
            }
        #endif
        do { controls = try await model.sync.controls() } catch { problem = error.localizedDescription }
        loaded = true
        configuring = features.contains("conversation")
        // Asleep, it has no agent to change: it is woken first, as it is on the Mac when it is looked at.
        if model.sync.state.chats.first(where: { $0.slot == slot })?.status == .asleep {
            waking = true
            defer { waking = false }
            do {
                guard try await model.sync.wakeUp(slot, wait: .milliseconds(wakeWaitMs)) else {
                    (problem, configuring) = ("This chat didn't wake up. Look at Lantern on your Mac.", false)
                    return
                }
            } catch {
                (problem, configuring) = (error.localizedDescription, false)
                return
            }
        }
        await configureRows()
    }

    /// Asks the Mac what the chat runs on, its rows held until it answers.
    private func configureRows() async {
        guard features.contains("conversation") else { return }
        configuring = true
        do { configuration = try await model.sync.conversationSettings(slot) } catch {
            // The rows go, and the sheet says why rather than leaving them out without a word.
            problem = "Couldn't get the provider and model: \(error.localizedDescription)"
        }
        configuring = false
    }
}

/// The project in its colour, then what the chat runs on, as quiet pills that wrap.
private struct FlowPills: View {
    let project: String?
    let color: String?
    let facts: [String]
    @Environment(\.theme) private var theme

    var body: some View {
        // Few enough to sit on one line, or two on a narrow phone.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { pills }
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) { projectPill }
                HStack(spacing: 6) { factPills }
            }
        }
    }

    @ViewBuilder private var pills: some View {
        projectPill
        factPills
    }

    @ViewBuilder private var projectPill: some View {
        if let project, !project.isEmpty {
            pill(project, dot: color.map { Color(hex: $0) } ?? theme.faint)
        }
    }

    @ViewBuilder private var factPills: some View {
        ForEach(facts, id: \.self) { pill($0, dot: nil) }
    }

    private func pill(_ text: String, dot: Color?) -> some View {
        HStack(spacing: 6) {
            if let dot { Circle().fill(dot).frame(width: 8, height: 8) }
            Text(text).lineLimit(1)
        }
        .font(.lantern(.footnote).weight(.semibold))
        .foregroundStyle(theme.muted)
        .padding(.horizontal, 10)
        .frame(height: 26)
        .background(theme.raised, in: Capsule())
    }
}

/// A setting as a row: its name, the chosen value with a menu of the choices, and what the choice does (or why one is off) under it.
private struct MenuRow: View {
    struct Extra {
        let title: String
        let choices: [SettingChoice]
        let selected: String
        let pick: (String) -> Void
    }

    let title: String
    let value: String
    let detail: String?
    let choices: [SettingChoice]
    let selected: String
    var disabled = false
    /// More choices, folded into a submenu ("Older models").
    var more: [SettingChoice] = []
    /// Another set of choices in the same menu, under a title (the presets under the models).
    var section: Extra?
    let pick: (String) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Menu {
                items(choices, selected: selected, pick: pick)
                if !more.isEmpty {
                    Menu("Older models") { items(more, selected: selected, pick: pick) }
                }
                if let section {
                    Section(section.title) { items(section.choices, selected: section.selected, pick: section.pick) }
                }
            } label: {
                HStack(spacing: 8) {
                    Text(title).foregroundStyle(theme.ink)
                    Spacer(minLength: 8)
                    Text(value).foregroundStyle(theme.muted).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(theme.faint)
                }
                .font(.lantern(.body))
                .contentShape(Rectangle())
            }
            .disabled(disabled)
            if let detail {
                Text(detail)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .settingsRow()
    }

    @ViewBuilder
    private func items(_ list: [SettingChoice], selected: String, pick: @escaping (String) -> Void) -> some View {
        ForEach(list, id: \.value) { c in
            Button {
                pick(c.value)
            } label: {
                if c.value == selected {
                    Label(c.label, systemImage: "checkmark")
                } else {
                    Text(c.label)
                }
                if let sub = c.off ?? c.hint { Text(sub) }
            }
            .disabled(c.off != nil)
        }
    }
}
