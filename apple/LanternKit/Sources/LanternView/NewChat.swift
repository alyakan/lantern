import Foundation
import LanternProtocol

// Starting a chat from the phone: which project it starts in (worked out from the words until one is picked by hand), and what it
// runs on, of what was chosen, sent only where it can be had (compose.ts, and the choices NewChatSheet.tsx makes before it sends).

public struct ProjectChoice: Equatable, Hashable, Sendable {
    public var id: String
    public var name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// Words as lower-case letters and digits with one space between, so a name is found whole ("in rayak," finds "rayak").
private func plainWords(_ text: String) -> String {
    text.lowercased().split { !($0.isLetter || $0.isNumber) }.joined(separator: " ")
}

/// The project a name in the words points at, said whole; the longest name first, so "lantern-mobile" wins over "lantern".
private func named(_ text: String, _ projects: [ProjectChoice]) -> ProjectChoice? {
    let words = " \(plainWords(text)) "
    for p in projects.sorted(by: { $0.name.count > $1.name.count }) {
        let name = plainWords(p.name)
        if !name.isEmpty, words.contains(" \(name) ") { return p }
    }
    return nil
}

/// The project to start in, and whether it was guessed from the words: a project named in them; else the one this phone last
/// started a chat in; else the Mac's first (the one used last there). Nil when the Mac lists none.
public func guessProject(_ text: String, _ projects: [ProjectChoice], last: String?) -> (project: ProjectChoice, guessed: Bool)? {
    if let said = named(text, projects) { return (said, true) }
    if let kept = projects.first(where: { $0.id == last }) { return (kept, false) }
    return projects.first.map { ($0, false) }
}

/// The project New chat was opened in. A start's Edit gives its folder (the id); a project's page knows only its name, as the
/// chats list carries it, so a name is matched too.
public func givenProject(_ given: String?, _ projects: [ProjectChoice]) -> ProjectChoice? {
    guard let given, !given.isEmpty else { return nil }
    return projects.first { $0.id == given } ?? projects.first { $0.name == given }
}

/// What was picked in the sheet (nil: the project's own).
public struct NewChatPicks: Equatable, Sendable {
    public var permissions: RemotePermissions = .ask
    public var workflow: RemoteWorkflow = .chat
    public var provider: String?
    public var model: String?
    public var effort: String?
    public var preset: String?
    public var account: String?

    public init() {}

    /// Where it runs: another provider's models are its own, and what it has none of (Auto, presets) is let go of, so a choice made
    /// for another provider is never sent to it.
    public func choosingProvider(_ id: String?, controls: Controls?) -> NewChatPicks {
        var next = self
        next.provider = id
        next.model = nil
        next.effort = nil
        if let p = providersOf(controls).first(where: { $0.id == id }) {
            if !p.auto { next.permissions = .ask }
            if !p.presets { next.preset = nil }
        }
        return next
    }

    /// A model and a preset are two ways to say the same thing: picking one lets go of the other.
    public func choosingModel(_ value: String?) -> NewChatPicks {
        var next = self
        next.model = value
        next.effort = nil
        if value != nil { next.preset = nil }
        return next
    }

    public func choosingPreset(_ id: String?) -> NewChatPicks {
        var next = self
        next.preset = id
        if id != nil {
            next.model = nil
            next.effort = nil
        }
        return next
    }
}

/// What is sent with a new chat; nil fields are the project's own.
public struct StartChoice: Equatable, Sendable {
    public var permissions: RemotePermissions?
    public var preset: String?
    public var workflow: RemoteWorkflow?
    public var provider: String?
    public var model: String?
    public var effort: String?
    public var account: String?

    public init(permissions: RemotePermissions? = nil, preset: String? = nil, workflow: RemoteWorkflow? = nil, provider: String? = nil, model: String? = nil, effort: String? = nil, account: String? = nil) {
        self.permissions = permissions
        self.preset = preset
        self.workflow = workflow
        self.provider = provider
        self.model = model
        self.effort = effort
        self.account = account
    }
}

/// What a new chat starts on, said and sent.
public struct NewChatStart: Equatable, Sendable {
    public var choice: StartChoice
    /// What it will run on, in a line: "Codex · Chat · Ask", "Work · Chat · Auto · Opus 5.5, High".
    public var summary: String
    /// Why Auto can't be had here (the Mac's setting, or a provider without it), or nil.
    public var note: String?
    /// The model chip's words: the model and its effort, the preset, or what the project runs on.
    public var modelLabel: String
}

/// Where the chat runs when the phone knows: the provider chosen, or Claude Code when it is the only one (with several and none
/// chosen, the project's own is the Mac's to know).
private func runsOn(_ controls: Controls?, _ provider: String?) -> String? {
    let providers = providersOf(controls)
    if let chosen = providers.first(where: { $0.id == provider }) { return chosen.id }
    return providers.isEmpty || (providers.count == 1 && providers[0].id == "claude") ? "claude" : nil
}

/// The models a new chat may be started on: where it runs' own, from a Mac that lists them.
public func newChatModels(_ controls: Controls?, provider: String?, features: Set<String>) -> [RemoteModel] {
    guard features.contains("newchatmodel"), let on = runsOn(controls, provider) else { return [] }
    let listed = controls?.models?.first { $0.provider == on }?.models ?? []
    // Each by name with its version, and told apart: a Mac that says only "Opus" is read from the model's id when it is one.
    let words = listed.map { modelWords($0.value, controls: controls, provider: on) }
    return listed.enumerated().map { i, m in
        var m = m
        m.name = words.filter { $0 == words[i] }.count > 1 ? "\(words[i]) (\(m.value))" : words[i]
        return m
    }
}

/// The accounts a new chat may run on: Claude's, when it is known to run on Claude Code, on a Mac that lists them.
public func newChatAccounts(_ controls: Controls?, provider: String?, features: Set<String>) -> [RemoteAccount] {
    features.contains("accounts") && runsOn(controls, provider) == "claude" ? accountsOf(controls) : []
}

public func newChatStart(_ picks: NewChatPicks, controls: Controls?, project: String?, features: Set<String>) -> NewChatStart {
    let chosen = providersOf(controls).first { $0.id == picks.provider }
    let picked = newChatModels(controls, provider: picks.provider, features: features).first { $0.value == picks.model }
    let account = newChatAccounts(controls, provider: picks.provider, features: features).first { $0.id == picks.account }
    let note = chosen.flatMap { $0.auto ? nil : noAutoOn($0.name) } ?? autoNote(controls)
    let mode: RemotePermissions = note != nil ? .ask : picks.permissions
    let flows = features.contains("workflow")
    let presetsHere = chosen?.presets ?? true

    var choice = StartChoice()
    if features.contains("controls"), controls != nil {
        choice.permissions = mode
        if let preset = picks.preset, presetsHere { choice.preset = preset }
        if flows, picks.workflow == .steps { choice.workflow = .steps }
        choice.provider = chosen?.id
        if let picked {
            choice.model = picked.value
            if let effort = picks.effort, picked.effortLevels.contains(effort) { choice.effort = effort }
        }
        choice.account = account?.id
    }

    // What the project runs on when nothing is chosen, as the Mac names it; its model only while it runs where the project does.
    let ownRun = projectRun(controls, project)
    let ownModel = chosen == nil || chosen?.id == ownRun?.provider ? ownRun?.model : nil
    let presetLabel = picks.preset.flatMap { id in controls?.presets.first { $0.id == id }?.name } ?? ownModel ?? "Project's own"
    let modelWords = picked.map { [$0.name, choice.effort.map(effortLabel)].compactMap { $0 }.joined(separator: ", ") } ?? presetLabel
    let summary = [
        chosen?.name,
        account?.name,
        flows ? (picks.workflow == .steps ? "Cards" : "Chat") : nil,
        permissionModes.first { $0.value == mode.rawValue }?.label,
        picked != nil || presetsHere ? modelWords : nil,
    ].compactMap { $0 }.joined(separator: " · ")
    let chip = picked.map { [$0.name, choice.effort.map(effortLabel)].compactMap { $0 }.joined(separator: " · ") }
        ?? (picks.preset != nil ? presetLabel : nil)
        ?? account?.name
        ?? chosen.map { [$0.name, ownModel].compactMap { $0 }.joined(separator: " · ") }
        ?? projectRunLabel(controls, project)
        ?? "Project's own"
    return NewChatStart(choice: choice, summary: summary, note: note, modelLabel: chip)
}
