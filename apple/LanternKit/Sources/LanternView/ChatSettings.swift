import LanternProtocol

// What a phone may choose for a chat (Ask or Auto, Chat or Cards, the account, the model and its effort, a preset), in words,
// and which of those this chat and this Mac allow now (controls.ts, and the choices ChatSettings.tsx makes before it draws).

/// One choice in a setting's menu: what is sent, its name, what it does, and why it can't be picked now (nil: it can).
public struct SettingChoice: Equatable, Hashable, Sendable {
    public var value: String
    public var label: String
    public var hint: String?
    public var off: String?

    public init(value: String, label: String, hint: String? = nil, off: String? = nil) {
        self.value = value
        self.label = label
        self.hint = hint
        self.off = off
    }
}

public let permissionModes = [
    SettingChoice(value: "ask", label: "Ask", hint: "Edits apply; commands and other actions ask you first"),
    SettingChoice(value: "auto", label: "Auto", hint: "A classifier approves most actions; you're rarely asked"),
]

/// What a phone may put a chat on: Chat or Cards (a chat in threads keeps its Workflow until its threads are closed).
public let workflowChoices = [
    SettingChoice(value: "chat", label: "Chat", hint: "A plain conversation: Claude works as you ask"),
    SettingChoice(value: "steps", label: "Cards", hint: "A deck of flash cards per stage: you mark each card and send the deck back. Claude suggests whether to build, review, debug or design"),
]

/// Why Auto can't be chosen: the Mac's setting (Settings › Remote control) is the Mac's to turn on.
public let autoOffNote = "Turn on “Let paired phones use Auto” in Lantern's Settings, under Remote control."

/// Why a thread has no choice of account: it goes where the chat that started it goes.
public let threadAccountNote = "A thread runs on its coordinator's account. Change it in the coordinator's chat."

/// Why a chat with threads can't be moved from here: this Mac is too old to take its threads along ("threadaccounts").
public let oldMacThreadsAccountNote = "This chat has threads on the same account. Update Lantern on your Mac to move them together."

/// What the account row says about a move.
public let accountMoveNote = "Moving it restarts the chat on the same conversation. The other account reads the whole history again, so its next reply uses more of its limit."

public func autoNote(_ controls: Controls?) -> String? {
    if let controls, !controls.allowAuto { return autoOffNote }
    return nil
}

/// Why Auto can't be chosen on a provider that has none.
public func noAutoOn(_ provider: String) -> String { "\(provider) has no Auto mode: it asks before it acts." }

/// Where a chat may be started, when the Mac offers more than Claude Code (an older Mac: only Claude).
public func providersOf(_ controls: Controls?) -> [RemoteProvider] { controls?.providers ?? [] }

/// The Claude accounts a chat may run on besides the default login.
public func accountsOf(_ controls: Controls?) -> [RemoteAccount] { controls?.accounts ?? [] }

/// An account's name by its id; nil for the default login, and for an account the Mac no longer lists.
public func accountName(_ controls: Controls?, _ id: String?) -> String? {
    guard let id else { return nil }
    return accountsOf(controls).first { $0.id == id }?.name
}

/// A preset's name by its id; the id itself when the Mac no longer lists it.
public func presetName(_ controls: Controls?, _ id: String) -> String {
    controls?.presets.first { $0.id == id }?.name ?? id
}

/// A provider's name by its id, as the Mac lists it ("claude" is Claude).
public func providerName(_ controls: Controls?, _ id: String) -> String {
    providersOf(controls).first { $0.id == id }?.name ?? (id == "claude" ? "Claude" : id)
}

/// What a project's new chats run on when the phone chooses nothing: its own entry, else the one for every other project.
public func projectRun(_ controls: Controls?, _ folder: String?) -> RemoteProjectRun? {
    let runs = controls?.runs ?? []
    return (folder.flatMap { f in runs.first { $0.folder == f } }) ?? runs.first { $0.folder == nil }
}

/// What a project runs on, in place of "the project's own" ("Opus 5.5", "Codex · gpt-5"). Nil when the Mac doesn't say.
public func projectRunLabel(_ controls: Controls?, _ folder: String?) -> String? {
    guard let run = projectRun(controls, folder) else { return nil }
    let parts = [run.provider == "claude" ? nil : providerName(controls, run.provider), run.model].compactMap { $0 }.filter { !$0.isEmpty }
    return parts.isEmpty ? "Claude" : parts.joined(separator: " · ")
}

/// Effort's levels as words ("xhigh" is "Extra high").
public func effortLabel(_ effort: String) -> String {
    switch effort {
    case "xhigh": "Extra high"
    default: effort.prefix(1).uppercased() + effort.dropFirst()
    }
}

public func workflowLabel(_ workflow: RemoteWorkflow) -> String {
    workflow == .team ? "Team" : workflowChoices.first { $0.value == workflow.rawValue }?.label ?? workflow.rawValue
}

/// Why a chat can't be switched now, or nil: switching restarts its agent, so only a chat doing nothing may be.
public func whyNotNow(_ chat: RemoteChat?) -> String? {
    switch chat?.status {
    case .idle?: nil
    case .working?, .needsYou?: "The agent is busy in this chat. Change it once it has finished."
    case .asleep?: "This chat is asleep. Wake it first."
    case .ended?: "This chat has stopped."
    default: "This chat isn't open on your Mac."
    }
}

/// A chat and its threads work together: the Mac doesn't stop and restart one under the others, now or once its turn ends.
public let busyWithThreadsNote = "This chat is working with its threads. Change it once it has finished."
/// The same for a thread, whose provider, model and effort alone are its own.
public let busyThreadNote = "A working thread can change its model and effort. This waits until it has finished."

/// What can be changed for a chat, and what the sheet offers for each.
public struct ChatSettingsSheet: Equatable, Sendable {
    /// Why nothing can change now (asleep, stopped, busy on an older Mac), or nil.
    public var off: String?
    /// The chat is working on a Mac that can change it anyway: ask whether to stop it now or wait for it to finish.
    public var asksWhen: Bool
    public var modes: [SettingChoice]
    /// Empty when this Mac can't switch it, or the chat is in threads.
    public var workflows: [SettingChoice]
    /// Empty for a provider with no advisor (the presets are Claude Code's models).
    public var presets: [SettingChoice]
    /// The default login first, then the Mac's accounts; empty when there is no choice.
    public var accounts: [SettingChoice]
    public var accountOff: String?
    public var providers: [SettingChoice]
    /// "Provider default" first, then the provider's models; empty when it can't switch models (or hasn't said).
    public var models: [SettingChoice]
    public var efforts: [SettingChoice]
    public var canClose: Bool
    /// Only a Mac that lists "rename" (an older one closes the link on it).
    public var canRename: Bool
    /// A change the Mac holds for the chat, in words.
    public var pendingNote: String?
}

/// A model's words in a picker, with its version: the name the Mac listed it under when that has one ("Opus 5.6"), else its id
/// made readable ("claude-opus-5-6" is "Opus 5.6"), else what it is called ("opus", a Codex model).
public func modelWords(_ value: String, controls: Controls?, provider: String?) -> String {
    let listed = controls?.models?.first { $0.provider == (provider ?? "claude") }?.models.first { $0.value == value }?.name
    // A digit in brackets ("Opus (1M context)") is the window's size, not the model's version.
    if let listed, listed.replacing(/\([^)]*\)|\[[^\]]*\]/, with: "").contains(where: \.isNumber) { return listed }
    let named = modelName(value)
    return named != value ? named : (listed ?? value)
}

/// The choices for a provider's models, each told apart: two that would read the same carry their ids too ("Opus 5.5 (opus)").
public func modelChoices(_ values: [String], controls: Controls?, provider: String?, off: String? = nil) -> [SettingChoice] {
    let words = values.map { modelWords($0, controls: controls, provider: provider) }
    return values.enumerated().map { i, value in
        SettingChoice(value: value, label: words.filter { $0 == words[i] }.count > 1 ? "\(words[i]) (\(value))" : words[i], off: off)
    }
}

/// What the sheet offers for a chat, given what the Mac allows (`controls`), what its provider can do (`configuration`, nil until it
/// has said), the features this Mac has, and every chat (`chats`), which says whether this one has threads.
public func chatSettingsSheet(chat: RemoteChat, chats: [RemoteChat] = [], controls: Controls?, configuration: ConversationConfiguration?, features: Set<String>) -> ChatSettingsSheet {
    let working = chat.status == .working || chat.status == .needsYou
    let kind = teamKindOf(chat, in: chats)
    let asksWhen = features.contains("switchbusy") && working && kind != .lead
    let off = asksWhen ? nil : working && kind == .lead ? busyWithThreadsNote : whyNotNow(chat)
    let howItRuns = off ?? (working && kind == .agent ? busyThreadNote : nil)
    let team = kind != nil
    let provider = chat.provider

    let autoOff: String? = if let configuration {
        configuration.capabilities.supportsAutoMode ? autoNote(controls) : noAutoOn(provider ?? configuration.provider)
    } else if let provider {
        noAutoOn(provider)
    } else {
        autoNote(controls)
    }
    let modes = permissionModes.map { m in
        var m = m
        m.off = howItRuns ?? (m.value == "auto" ? autoOff : nil)
        return m
    }
    let flows = features.contains("workflow") && !team && (chat.workflow == .chat || chat.workflow == .steps)
    let noPresets = configuration.map { !$0.capabilities.supportsAdvisor } ?? (provider != nil)
    let presets = noPresets ? [] : (controls?.presets ?? []).map { SettingChoice(value: $0.id, label: $0.name, hint: $0.summary, off: howItRuns) }
    let listed = features.contains("accounts") && provider == nil ? accountsOf(controls) : []
    let accounts = listed.isEmpty ? [] : [SettingChoice(value: "", label: "Default login")] + listed.map { SettingChoice(value: $0.id, label: $0.name) }
    let models = configuration.map { c in
        c.capabilities.modelSwitchable ? [SettingChoice(value: "", label: "Provider default", off: off)] + modelChoices(c.models, controls: controls, provider: provider ?? c.provider, off: off) : []
    } ?? []
    let efforts = configuration.map { c in
        c.capabilities.supportsEffort ? c.effortLevels.map { SettingChoice(value: $0, label: effortLabel($0), off: off) } : []
    } ?? []
    let pendingNote = chat.pending.map { p in
        p.when == .now ? "Stopping to change to \(p.text)…" : "Changes to \(p.text) once \(provider ?? "Claude") finishes."
    }
    return ChatSettingsSheet(
        off: off,
        asksWhen: asksWhen,
        modes: modes,
        workflows: flows ? workflowChoices.map { var w = $0; w.off = off; return w } : [],
        presets: presets,
        accounts: accounts,
        // A thread goes where its coordinator goes only while that chat is on Claude Code (or isn't listed): under one on another
        // provider it has no account to follow, and is moved like any chat.
        accountOff: kind == .agent && (chats.first { $0.slot == chat.lead }.map { $0.provider == nil } ?? true) ? threadAccountNote : kind == .lead && !features.contains("threadaccounts") ? oldMacThreadsAccountNote : whyNotNow(chat),
        providers: providersOf(controls).map { SettingChoice(value: $0.id, label: $0.name, off: off) },
        models: models,
        efforts: efforts,
        canClose: features.contains("close") && (!team || features.contains("teamclose")),
        canRename: features.contains("rename"),
        pendingNote: pendingNote
    )
}

/// The settings a phone switches, one at a time.
public enum SettingKind: String, Sendable {
    case mode, preset, workflow, account
}

/// What is being switched, and to what, until the chat says it changed.
public struct SettingSwitch: Equatable, Sendable {
    public var kind: SettingKind
    public var to: String

    public init(kind: SettingKind, to: String) {
        self.kind = kind
        self.to = to
    }
}

/// A setting's row as drawn: the choice ticked in its menu, the word shown for it, the line under it, and whether it is switching.
public struct SettingRow: Equatable, Sendable {
    public var selected: String
    public var value: String
    public var detail: String?
    public var busy: Bool

    public init(selected: String, value: String, detail: String?, busy: Bool) {
        self.selected = selected
        self.value = value
        self.detail = detail
        self.busy = busy
    }
}

/// The choice the Mac holds for the chat until its turn ends (an account move is never held).
private func held(_ kind: SettingKind, _ chat: RemoteChat) -> String? {
    switch kind {
    case .account: nil
    case .mode: chat.pending?.permissions?.rawValue
    case .workflow: chat.pending?.workflow?.rawValue
    case .preset: chat.pending?.preset
    }
}

/// What a row says about its choices: why one is off (unless it is the reason said once over the sheet, `quiet`), else what the
/// chosen one does.
public func noteOf(_ choices: [SettingChoice], _ selected: String, quiet: String? = nil) -> String? {
    choices.first { $0.off != nil && $0.off != quiet }?.off ?? choices.first { $0.value == selected }?.hint
}

/// A setting's row: what is chosen is what the chat says, or what it is switching to, or what the Mac holds for it, so a refused
/// switch goes back by itself.
public func settingRow(_ kind: SettingKind, choices: [SettingChoice], value: String, chat: RemoteChat, switching: SettingSwitch?, quiet: String? = nil) -> SettingRow {
    let waiting = held(kind, chat)
    let selected = switching?.kind == kind ? switching!.to : (waiting ?? value)
    let busy = switching?.kind == kind || (waiting != nil && chat.pending?.when == .now)
    let label = choices.first { $0.value == selected }?.label ?? selected
    let detail = busy ? "Switching…" : waiting != nil ? "\(label), after this turn." : noteOf(choices, selected, quiet: quiet)
    return SettingRow(selected: selected, value: busy ? "Switching…" : label, detail: detail, busy: busy)
}

/// The chat says the switch went through.
public func switched(_ s: SettingSwitch, chat: RemoteChat) -> Bool {
    switch s.kind {
    case .mode: chat.permissions?.rawValue == s.to
    case .workflow: chat.workflow?.rawValue == s.to
    case .preset: chat.preset == s.to
    case .account: (chat.account ?? "") == s.to
    }
}

/// Under the chat's title, only what it runs on when that isn't the default (the provider, else the Claude account), and
/// "Switching…" while a change goes through. Nil when there is nothing to say.
public func settingsLine(chat: RemoteChat, controls: Controls?, switching: SettingSwitch?) -> String? {
    let parts = [chat.provider ?? accountName(controls, chat.account), switching == nil ? nil : "Switching…"].compactMap { $0 }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
}
