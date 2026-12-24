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

/// What a tap in the panel chooses.
public enum NewChatPick: Equatable, Hashable, Sendable {
    /// Nil: whatever the project runs on, from a Mac that doesn't say what that is.
    case agent(String?)
    /// Nil: the default login.
    case account(String?)
    /// No model or preset of the phone's choosing: what the Mac has for this agent.
    case usual
    case model(String)
    case preset(String)
    /// Nil: the model's own default.
    case effort(String?)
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
    /// What was chosen under each agent left for another, to come back to (nil: your usual agent).
    private var left: [String?: Left] = [:]

    private struct Left: Equatable, Sendable {
        var model: String?
        var effort: String?
        var preset: String?
    }

    public init() {}

    /// Where it runs: another agent's models are its own, so what was chosen for one is put by and never sent to another. Ask or
    /// Auto stays chosen (an agent with no Auto is sent Ask), for going back.
    public func choosingProvider(_ id: String?, controls: Controls?) -> NewChatPicks {
        if id == provider { return self }
        var next = self
        next.left[provider] = Left(model: model, effort: effort, preset: preset)
        let back = left[id]
        next.provider = id
        next.model = back?.model
        next.effort = back?.effort
        next.preset = back?.preset
        return next
    }

    /// One tap in the panel. Anything chosen under an agent keeps that agent, so it still holds when the words point at a project
    /// that runs on another (and the Mac takes a model only with its agent named).
    public func choosing(_ pick: NewChatPick, controls: Controls?, project: String?) -> NewChatPicks {
        if case let .agent(id) = pick { return choosingProvider(id, controls: controls) }
        var next = self
        if !onlyClaude(controls), let agent = newChatAgent(self, controls: controls, project: project) {
            next.provider = agent
        }
        switch pick {
        case .agent: break
        case let .account(id): next.account = id
        case .usual: (next.model, next.preset, next.effort) = (nil, nil, nil)
        case let .model(value): next = next.choosingModel(value)
        case let .preset(id): next = next.choosingPreset(id)
        case let .effort(level):
            // An effort can't be sent without its model: on the usual one, it takes that model with it.
            let shown = Standing(next, controls: controls, project: project, features: ["newchatmodel"]).shown
            next.model = level == nil ? next.model : shown?.value
            next.effort = level
        }
        return next
    }

    /// A model and a preset are two ways to say the same thing: picking one lets go of the other. The effort stays chosen, and
    /// is sent only to a model that has it.
    public func choosingModel(_ value: String?) -> NewChatPicks {
        var next = self
        next.model = value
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
    /// Why Auto can't be had here (the Mac's setting, or an agent without it), or nil.
    public var note: String?
    /// What will run, said whole (VoiceOver's): the agent (when there is more than one), the account, and the model with its
    /// effort, the preset, or the usual one.
    public var modelLabel: String
    /// The same on the button, at a glance: the model with its effort, or the agent when its model isn't known.
    public var short: String
    /// Chosen besides the model, and not to be missed: the account, and Cards.
    public var besides: String?
}

/// One row of the panel: what a tap on it chooses, what it says, and whether it is what's chosen.
public struct NewChatRow: Equatable, Sendable {
    public var pick: NewChatPick
    public var title: String
    public var detail: String?
    public var selected: Bool

    public init(pick: NewChatPick, title: String, detail: String? = nil, selected: Bool) {
        self.pick = pick
        self.title = title
        self.detail = detail
        self.selected = selected
    }
}

/// What there is to choose for a new chat, under the agent it runs on. A list with nothing to choose is empty, and not shown.
public struct NewChatPanel: Equatable, Sendable {
    public var agents: [NewChatRow] = []
    public var accounts: [NewChatRow] = []
    /// The usual model first, then the agent's latest, four in all; the usual one, a model and a preset are one choice.
    public var models: [NewChatRow] = []
    /// The agent's other models.
    public var older: [NewChatRow] = []
    public var presets: [NewChatRow] = []
    public var efforts: [NewChatRow] = []
    /// Said when the agent has nothing to choose.
    public var note: String?

    public var isEmpty: Bool { agents.isEmpty && accounts.isEmpty && models.isEmpty && presets.isEmpty }
}

/// A Mac with nothing but Claude Code to run a chat on (it then lists no providers).
private func onlyClaude(_ controls: Controls?) -> Bool {
    let providers = providersOf(controls)
    return providers.isEmpty || (providers.count == 1 && providers[0].id == "claude")
}

/// Where the chat runs when the phone knows: the agent chosen, else where the Mac says the project runs, else Claude Code when it
/// is the only one. Nil: several, none chosen, and a Mac that doesn't say.
public func newChatAgent(_ picks: NewChatPicks, controls: Controls?, project: String?) -> String? {
    if onlyClaude(controls) { return "claude" }
    let providers = providersOf(controls)
    if let chosen = providers.first(where: { $0.id == picks.provider }) { return chosen.id }
    let own = projectRun(controls, project)?.provider
    return providers.first { $0.id == own }?.id
}

/// The models a new chat may be started on: the agent's own, from a Mac that lists them.
public func newChatModels(_ controls: Controls?, provider: String?, features: Set<String>) -> [RemoteModel] {
    guard features.contains("newchatmodel"), let on = onlyClaude(controls) ? "claude" : provider else { return [] }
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
    let on = onlyClaude(controls) ? "claude" : provider
    return features.contains("accounts") && on == "claude" ? accountsOf(controls) : []
}

/// What stands for the picks under the agent they run on: only what that agent lists is shown, said or sent.
private struct Standing {
    var agent: String?
    var entry: RemoteProvider?
    var models: [RemoteModel]
    var model: RemoteModel?
    var effort: String?
    var presets: [RemotePreset]
    var preset: RemotePreset?
    var accounts: [RemoteAccount]
    var account: RemoteAccount?
    /// The project's own model or preset, while the chat runs where the project does.
    var own: String?
    var ownEffort: String?
    /// The listed model that the project's own is, when it is one (and not a preset).
    var usual: RemoteModel?
    /// The model ticked: the one chosen, else the usual one.
    var shown: RemoteModel? { model ?? (preset == nil ? usual : nil) }

    init(_ picks: NewChatPicks, controls: Controls?, project: String?, features: Set<String>) {
        let agent = newChatAgent(picks, controls: controls, project: project)
        self.agent = agent
        entry = providersOf(controls).first { $0.id == agent }
        models = newChatModels(controls, provider: agent, features: features)
        let model = models.first { $0.value == picks.model }
        self.model = model
        effort = picks.effort.flatMap { model?.effortLevels.contains($0) == true ? $0 : nil }
        presets = entry?.presets == false ? [] : controls?.presets ?? []
        preset = presets.first { $0.id == picks.preset }
        accounts = newChatAccounts(controls, provider: agent, features: features)
        account = accounts.first { $0.id == picks.account }
        let run = projectRun(controls, project)
        if let run, run.provider == agent {
            own = run.model.map { modelWords($0, controls: controls, provider: agent) }
            ownEffort = run.effort
            if !presets.contains(where: { $0.name == run.model }) {
                usual = models.first { $0.value == run.model || $0.name == own }
            }
        }
    }
}

public func newChatPanel(_ picks: NewChatPicks, controls: Controls?, project: String?, features: Set<String>) -> NewChatPanel {
    var panel = NewChatPanel()
    guard features.contains("controls"), controls != nil else { return panel }
    let now = Standing(picks, controls: controls, project: project, features: features)
    let providers = providersOf(controls)

    // From a Mac that doesn't say where the project runs, the project's own is a choice of its own, to come back to.
    let own = projectRun(controls, project)?.provider
    if !onlyClaude(controls), !providers.contains(where: { $0.id == own }) {
        panel.agents = [NewChatRow(pick: .agent(nil), title: "Your usual agent", selected: now.agent == nil)]
    }
    // One agent is no choice.
    if !onlyClaude(controls) {
        panel.agents += providers.map { NewChatRow(pick: .agent($0.id), title: $0.name, selected: $0.id == now.agent) }
    }

    if !now.accounts.isEmpty {
        panel.accounts = [NewChatRow(pick: .account(nil), title: "Default login", selected: now.account == nil)]
            + now.accounts.map { NewChatRow(pick: .account($0.id), title: $0.name, selected: $0.id == now.account?.id) }
    }

    // Standard alone is no choice of preset.
    let presets = now.presets.contains { $0.id != "default" } ? now.presets : []
    panel.presets = presets.map { NewChatRow(pick: .preset($0.id), title: $0.name, detail: $0.summary.isEmpty ? nil : $0.summary, selected: $0.id == now.preset?.id) }

    if !now.models.isEmpty || !panel.presets.isEmpty {
        // Its effort is said where the effort is chosen, or here when it has nowhere else to be (the usual one is a preset).
        let marked = "This project's usual"
        let markedWhole = [marked, now.ownEffort.map { "\(effortLabel($0)) effort" }].compactMap { $0 }.joined(separator: " · ")
        var listed = now.models.map { m in
            NewChatRow(pick: .model(m.value), title: m.name, detail: m.value == now.usual?.value ? marked : nil, selected: m.value == now.shown?.value)
        }
        // The usual one has a row of its own only when it isn't one of those (a preset, or a model the phone can't name).
        if now.usual == nil {
            let usual = NewChatRow(pick: .usual, title: now.own ?? "Your usual model", detail: now.own == nil ? "As set on your Mac" : markedWhole,
                                   selected: now.model == nil && now.preset == nil)
            listed.insert(usual, at: 0)
        }
        // Four are read at a glance; the rest are a page further.
        panel.models = Array(listed.prefix(4))
        panel.older = Array(listed.dropFirst(4))
    }

    if let shown = now.shown, !shown.effortLevels.isEmpty {
        // What no choice of effort means: the Mac's own for this agent, named when the Mac said it for this model.
        let own = shown.value == now.usual?.value ? now.ownEffort.flatMap { shown.effortLevels.contains($0) ? $0 : nil } : nil
        panel.efforts = [NewChatRow(pick: .effort(nil), title: own.map { "Usual: \(effortLabel($0))" } ?? "Default", selected: now.effort == nil)]
            + shown.effortLevels.map { NewChatRow(pick: .effort($0), title: effortLabel($0), selected: $0 == now.effort) }
    }

    if features.contains("newchatmodel"), now.models.isEmpty, panel.presets.isEmpty, let name = now.entry?.name {
        panel.note = "Your Mac didn't list models for \(name), so it uses your usual one."
    }
    return panel
}

/// Over the empty box: who will do it.
public func newChatPlaceholder(_ picks: NewChatPicks, controls: Controls?, project: String?) -> String {
    if onlyClaude(controls) { return "What should Claude do?" }
    let providers = providersOf(controls)
    let agent = newChatAgent(picks, controls: controls, project: project)
    guard let name = providers.first(where: { $0.id == agent })?.name else { return "What should the agent work on?" }
    return "What should \(name) do?"
}

public func newChatStart(_ picks: NewChatPicks, controls: Controls?, project: String?, features: Set<String>) -> NewChatStart {
    let now = Standing(picks, controls: controls, project: project, features: features)
    let note = now.entry.flatMap { $0.auto ? nil : noAutoOn($0.name) } ?? autoNote(controls)

    var choice = StartChoice()
    if features.contains("controls"), controls != nil {
        choice.permissions = note != nil ? .ask : picks.permissions
        choice.preset = now.preset?.id
        if features.contains("workflow"), picks.workflow == .steps { choice.workflow = .steps }
        choice.model = now.model?.value
        choice.effort = now.effort
        choice.account = now.account?.id
        // Only an agent the phone chose; a model always goes with its agent.
        let picked = providersOf(controls).first { $0.id == picks.provider }?.id
        choice.provider = picked ?? (now.model != nil ? now.entry?.id : nil)
    }

    let several = !onlyClaude(controls)
    let what: String? = now.model?.name ?? now.preset?.name ?? now.own ?? (now.agent == nil ? nil : several ? "Usual model" : "Your usual model")
    let label = [several ? now.entry?.name : nil, now.account?.name, what, now.effort.map(effortLabel)].compactMap { $0 }.joined(separator: " · ")
    let named = now.model?.name ?? now.preset.map { "\($0.name) preset" } ?? now.own ?? (several ? now.entry?.name ?? "Your usual agent" : "Your usual model")
    let besides = [now.account?.name, choice.workflow == .steps ? "Cards" : nil].compactMap { $0 }.joined(separator: " · ")
    return NewChatStart(choice: choice, note: note, modelLabel: label.isEmpty ? "Your usual agent" : label,
                        short: [named, now.effort.map(effortLabel)].compactMap { $0 }.joined(separator: " · "), besides: besides.isEmpty ? nil : besides)
}
