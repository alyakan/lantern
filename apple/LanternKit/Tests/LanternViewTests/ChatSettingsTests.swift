import LanternProtocol
import LanternView
import Testing

private func chat(status: ChatStatus = .idle, permissions: RemotePermissions? = .ask, workflow: RemoteWorkflow? = .chat, preset: String? = nil,
                  provider: String? = nil, account: String? = nil, lead: String? = nil, pending: RemotePending? = nil) -> RemoteChat
{
    var c = RemoteChat(activeAt: 1, lastSeq: 1, lead: lead, project: "lantern", slot: "a", status: status, title: "Release", workflow: workflow)
    c.permissions = permissions
    c.preset = preset
    c.provider = provider
    c.account = account
    c.pending = pending
    return c
}

private let presets = [RemotePreset(id: "default", name: "Standard", summary: "One model"), RemotePreset(id: "max", name: "Max", summary: "Opus advisor")]
private func controls(auto: Bool = true, accounts: [RemoteAccount]? = nil, providers: [RemoteProvider]? = nil, runs: [RemoteProjectRun]? = nil) -> Controls {
    Controls(accounts: accounts, allowAuto: auto, presets: presets, providers: providers, runs: runs)
}

private func caps(auto: Bool = true, advisor: Bool = true, models: Bool = true, effort: Bool = true) -> Capabilities {
    Capabilities(canLeadTeam: true, modelSwitchable: models, phoneApprovals: true, publishesArtifacts: true, reportsCostUsd: true, supportsAdvisor: advisor,
                 supportsAutoMode: auto, supportsClear: true, supportsCompact: true, supportsEffort: effort, supportsImages: true, supportsLanternTools: true,
                 supportsRecap: true, supportsSkills: true)
}

private func config(provider: String = "claude", model: String? = "opus", effort: String? = "high", caps c: Capabilities = caps()) -> ConversationConfiguration {
    ConversationConfiguration(capabilities: c, effort: effort, effortLevels: ["low", "high", "xhigh"], model: model, models: ["opus", "sonnet"], provider: provider)
}

private let all: Set<String> = ["conversation", "close", "teamclose", "workflow", "switchbusy", "accounts", "rename"]

@Suite("Why a chat can't change now")
struct WhyNotNowTests {
    @Test func onlyAnIdleChatMayChange() {
        #expect(whyNotNow(chat(status: .idle)) == nil)
        #expect(whyNotNow(chat(status: .working)) == "The agent is busy in this chat. Change it once it has finished.")
        #expect(whyNotNow(chat(status: .needsYou)) == "The agent is busy in this chat. Change it once it has finished.")
        #expect(whyNotNow(chat(status: .asleep)) == "This chat is asleep. Wake it first.")
        #expect(whyNotNow(chat(status: .ended)) == "This chat has stopped.")
        #expect(whyNotNow(nil) == "This chat isn't open on your Mac.")
    }
}

@Suite("Names the Mac gives")
struct ControlNameTests {
    @Test func autoIsOffUntilTheMacAllowsIt() {
        #expect(autoNote(controls(auto: false)) == "Turn on “Let paired phones use Auto” in Lantern's Settings, under Remote control.")
        #expect(autoNote(controls(auto: true)) == nil)
        #expect(autoNote(nil) == nil)
    }

    @Test func anAccountIsNamedOnlyWhileTheMacListsIt() {
        let c = controls(accounts: [RemoteAccount(id: "p", name: "Personal")])
        #expect(accountName(c, "p") == "Personal")
        #expect(accountName(c, "gone") == nil)
        #expect(accountName(c, nil) == nil)
    }

    @Test func aPresetGoneSinceKeepsItsId() {
        #expect(presetName(controls(), "max") == "Max")
        #expect(presetName(controls(), "old") == "old")
    }

    @Test func effortReadsAsWords() {
        #expect(effortLabel("xhigh") == "Extra high")
        #expect(effortLabel("high") == "High")
        #expect(effortLabel("turbo") == "Turbo")
    }

    @Test func aProjectRunsOnItsOwnEntryElseTheDefault() {
        let c = controls(providers: [RemoteProvider(auto: false, id: "codex", name: "Codex", presets: false)],
                         runs: [RemoteProjectRun(folder: nil, model: "Opus 5.5", provider: "claude"), RemoteProjectRun(folder: "/x", model: "gpt-5", provider: "codex")])
        #expect(projectRunLabel(c, "/x") == "Codex · gpt-5")
        #expect(projectRunLabel(c, "/y") == "Opus 5.5")
        #expect(projectRunLabel(controls(), "/y") == nil)
        #expect(projectRunLabel(controls(runs: [RemoteProjectRun(folder: nil, provider: "claude")]), nil) == "Claude")
    }
}

@Suite("The chat's settings sheet")
struct ChatSettingsSheetTests {
    @Test func anIdleClaudeChatOffersEverything() {
        let s = chatSettingsSheet(chat: chat(), controls: controls(accounts: [RemoteAccount(id: "p", name: "Personal")]), configuration: config(), features: all)
        #expect(s.off == nil)
        #expect(!s.asksWhen)
        #expect(s.modes.map(\.value) == ["ask", "auto"])
        #expect(s.modes.allSatisfy { $0.off == nil })
        #expect(s.workflows.map(\.label) == ["Chat", "Cards"])
        #expect(s.presets.map(\.value) == ["default", "max"])
        #expect(s.models.map(\.value) == ["", "opus", "sonnet"])
        #expect(s.models.first?.label == "Provider default")
        #expect(s.efforts.map(\.label) == ["Low", "High", "Extra high"])
        #expect(s.accounts.map(\.label) == ["Default login", "Personal"])
        #expect(s.accountOff == nil)
        #expect(s.canClose)
    }

    @Test func autoIsOffWhenTheMacSaysSo() {
        let s = chatSettingsSheet(chat: chat(), controls: controls(auto: false), configuration: config(), features: all)
        #expect(s.modes[1].off == autoNote(controls(auto: false)))
        #expect(s.modes[0].off == nil)
    }

    @Test func aProviderWithoutAutoSaysSo() {
        let s = chatSettingsSheet(chat: chat(provider: "Codex"), controls: controls(), configuration: config(provider: "codex", caps: caps(auto: false, advisor: false)), features: all)
        #expect(s.modes[1].off == "Codex has no Auto mode: it asks before it acts.")
        #expect(s.presets.isEmpty)
        #expect(s.accounts.isEmpty)
    }

    @Test func beforeTheConfigurationComesAnotherProviderStillHasNoAutoOrPresets() {
        let s = chatSettingsSheet(chat: chat(provider: "Codex"), controls: controls(), configuration: nil, features: all)
        #expect(s.modes[1].off == "Codex has no Auto mode: it asks before it acts.")
        #expect(s.presets.isEmpty)
        #expect(s.models.isEmpty)
    }

    @Test func aWorkingChatAsksWhenOnAMacThatCanSwitchBusyChats() {
        let s = chatSettingsSheet(chat: chat(status: .working), controls: controls(), configuration: config(), features: all)
        #expect(s.off == nil)
        #expect(s.asksWhen)
        // An account move is never held for later.
        #expect(s.accountOff == nil || s.accounts.isEmpty)
    }

    @Test func aWorkingChatWithThreadsWaitsRatherThanOfferingWhatTheMacWouldDrop() {
        let lead = chat(status: .working)
        var thread = chat(lead: "a")
        thread.slot = "t"
        let s = chatSettingsSheet(chat: lead, chats: [lead, thread], controls: controls(), configuration: config(), features: all)
        #expect(!s.asksWhen)
        #expect(s.off == busyWithThreadsNote)
        #expect(s.modes.allSatisfy { $0.off == busyWithThreadsNote } && s.models.allSatisfy { $0.off == busyWithThreadsNote })
        // Once it has finished it changes as any chat does.
        let done = chat(status: .idle)
        #expect(chatSettingsSheet(chat: done, chats: [done, thread], controls: controls(), configuration: config(), features: all).off == nil)
    }

    @Test func aWorkingThreadChangesItsModelButNotHowItRuns() {
        let lead = chat()
        var thread = chat(status: .working, lead: "a")
        thread.slot = "t"
        let s = chatSettingsSheet(chat: thread, chats: [lead, thread], controls: controls(), configuration: config(), features: all)
        #expect(s.asksWhen && s.off == nil)
        #expect(s.modes.allSatisfy { $0.off == busyThreadNote } && s.presets.allSatisfy { $0.off == busyThreadNote })
        #expect(s.models.allSatisfy { $0.off == nil } && s.efforts.allSatisfy { $0.off == nil })
    }

    @Test func aWorkingChatIsOffOnAnOlderMac() {
        let s = chatSettingsSheet(chat: chat(status: .working), controls: controls(), configuration: config(), features: all.subtracting(["switchbusy"]))
        #expect(s.off == "The agent is busy in this chat. Change it once it has finished.")
        #expect(!s.asksWhen)
        #expect(s.modes.allSatisfy { $0.off == s.off })
    }

    @Test func aWorkingChatCantMoveAccounts() {
        let s = chatSettingsSheet(chat: chat(status: .working), controls: controls(accounts: [RemoteAccount(id: "p", name: "Personal")]), configuration: config(), features: all)
        #expect(s.accountOff == "The agent is busy in this chat. Change it once it has finished.")
    }

    @Test func aChatMovesToAnAccountWithItsThreadsButAThreadDoesNotMoveAlone() {
        let me = chat()
        var thread = chat()
        thread.slot = "t"
        thread.lead = me.slot
        let on = controls(accounts: [RemoteAccount(id: "p", name: "Personal")])
        let withThreads = all.union(["threadaccounts"])
        #expect(chatSettingsSheet(chat: me, chats: [me, thread], controls: on, configuration: config(), features: withThreads).accountOff == nil)
        #expect(chatSettingsSheet(chat: thread, chats: [me, thread], controls: on, configuration: config(), features: withThreads).accountOff == "A thread runs on its coordinator's account. Change it in the coordinator's chat.")
        // An older Mac refuses a chat with threads.
        #expect(chatSettingsSheet(chat: me, chats: [me, thread], controls: on, configuration: config(), features: all).accountOff == "This chat has threads on the same account. Update Lantern on your Mac to move them together.")
    }

    @Test func aClaudeThreadUnderACoordinatorOnAnotherProviderMovesByItself() {
        var lead = chat()
        lead.provider = "Codex"
        var thread = chat()
        thread.slot = "t"
        thread.lead = lead.slot
        let on = controls(accounts: [RemoteAccount(id: "p", name: "Personal")])
        let s = chatSettingsSheet(chat: thread, chats: [lead, thread], controls: on, configuration: config(), features: all.union(["threadaccounts"]))
        #expect(s.accountOff == nil)
        #expect(!s.accounts.isEmpty)
    }

    @Test func aTeamKeepsItsWorkflowOnTheMac() {
        let s = chatSettingsSheet(chat: chat(workflow: .team), controls: controls(accounts: [RemoteAccount(id: "p", name: "Personal")]), configuration: config(), features: all)
        #expect(s.workflows.isEmpty)
        #expect(s.canClose)
        let older = chatSettingsSheet(chat: chat(workflow: .team), controls: controls(), configuration: config(), features: all.subtracting(["teamclose"]))
        #expect(!older.canClose)
    }

    @Test func aChatWithThreadsKeepsItsWorkflowOnTheMacThoughTheMacSaysChat() {
        let me = chat()
        var thread = RemoteChat(activeAt: 1, lastSeq: 1, lead: "a", project: "lantern", slot: "w1", status: .working, title: "Part one", workflow: .chat)
        thread.permissions = .ask
        let s = chatSettingsSheet(chat: me, chats: [me, thread], controls: controls(), configuration: config(), features: all)
        #expect(s.workflows.isEmpty)
        #expect(!chatSettingsSheet(chat: me, chats: [me], controls: controls(), configuration: config(), features: all).workflows.isEmpty)
    }

    @Test func aMacWithoutTheFeaturesOffersLess() {
        let s = chatSettingsSheet(chat: chat(), controls: controls(accounts: [RemoteAccount(id: "p", name: "Personal")]), configuration: nil, features: [])
        #expect(s.workflows.isEmpty)
        #expect(s.accounts.isEmpty)
        #expect(!s.canClose)
        // An older Mac closes the link on a rename it doesn't know.
        #expect(!s.canRename)
        #expect(chatSettingsSheet(chat: chat(), controls: controls(), configuration: nil, features: all).canRename)
        #expect(s.presets.map(\.value) == ["default", "max"])
    }

    @Test func aWaitingChangeIsSaid() {
        let later = chatSettingsSheet(chat: chat(status: .working, pending: RemotePending(permissions: .auto, text: "Auto", when: .finished)), controls: controls(), configuration: nil, features: all)
        #expect(later.pendingNote == "Changes to Auto once Claude finishes.")
        let now = chatSettingsSheet(chat: chat(status: .working, provider: "Codex", pending: RemotePending(text: "Max", when: .now)), controls: controls(), configuration: nil, features: all)
        #expect(now.pendingNote == "Stopping to change to Max…")
    }
}

@Suite("A setting's row")
struct SettingRowTests {
    let choices = [SettingChoice(value: "ask", label: "Ask", hint: "asks"), SettingChoice(value: "auto", label: "Auto", hint: "rarely asks")]

    @Test func showsTheChosenOneAndWhatItDoes() {
        let r = settingRow(.mode, choices: choices, value: "auto", chat: chat(), switching: nil)
        #expect(r == SettingRow(selected: "auto", value: "Auto", detail: "rarely asks", busy: false))
    }

    @Test func saysSwitchingWhileItDoes() {
        let r = settingRow(.mode, choices: choices, value: "ask", chat: chat(), switching: SettingSwitch(kind: .mode, to: "auto"))
        #expect(r == SettingRow(selected: "auto", value: "Switching…", detail: "Switching…", busy: true))
        // Another setting switching leaves this one be.
        #expect(!settingRow(.mode, choices: choices, value: "ask", chat: chat(), switching: SettingSwitch(kind: .preset, to: "max")).busy)
    }

    @Test func aChangeHeldForLaterSaysWhen() {
        let held = chat(status: .working, pending: RemotePending(permissions: .auto, text: "Auto", when: .finished))
        #expect(settingRow(.mode, choices: choices, value: "ask", chat: held, switching: nil) == SettingRow(selected: "auto", value: "Auto", detail: "Auto, after this turn.", busy: false))
        let now = chat(status: .working, pending: RemotePending(permissions: .auto, text: "Auto", when: .now))
        #expect(settingRow(.mode, choices: choices, value: "ask", chat: now, switching: nil).busy)
    }

    @Test func aChoiceThatIsOffSaysWhyUnlessEveryOneIs() {
        let off = [choices[0], SettingChoice(value: "auto", label: "Auto", hint: "rarely asks", off: "Turn it on")]
        #expect(settingRow(.mode, choices: off, value: "ask", chat: chat(), switching: nil).detail == "Turn it on")
        // The reason all of them are off is said once over the sheet, so the row keeps its hint.
        let quiet = off.map { var c = $0; c.off = "busy"; return c }
        #expect(settingRow(.mode, choices: quiet, value: "ask", chat: chat(), switching: nil, quiet: "busy").detail == "asks")
    }
}

@Suite("When a switch is over")
struct SwitchedTests {
    @Test func theChatSaysItChanged() {
        #expect(switched(SettingSwitch(kind: .mode, to: "auto"), chat: chat(permissions: .auto)))
        #expect(!switched(SettingSwitch(kind: .mode, to: "auto"), chat: chat(permissions: .ask)))
        #expect(switched(SettingSwitch(kind: .workflow, to: "steps"), chat: chat(workflow: .steps)))
        #expect(switched(SettingSwitch(kind: .preset, to: "max"), chat: chat(preset: "max")))
        #expect(switched(SettingSwitch(kind: .account, to: ""), chat: chat(account: nil)))
        #expect(switched(SettingSwitch(kind: .account, to: "p"), chat: chat(account: "p")))
    }
}

@Suite("The line under a chat's title")
struct SettingsLineTests {
    @Test func namesWhereItRunsWhenNotTheDefault() {
        #expect(settingsLine(chat: chat(), controls: controls(), switching: nil) == nil)
        #expect(settingsLine(chat: chat(provider: "Codex"), controls: controls(), switching: nil) == "Codex")
        #expect(settingsLine(chat: chat(account: "p"), controls: controls(accounts: [RemoteAccount(id: "p", name: "Personal")]), switching: nil) == "Personal")
        #expect(settingsLine(chat: chat(), controls: controls(), switching: SettingSwitch(kind: .mode, to: "auto")) == "Switching…")
    }
}

@Suite("A model is named with its version")
struct ModelWordsTests {
    private func listing(_ models: [RemoteModel]) -> Controls {
        Controls(allowAuto: true, models: [RemoteModels(models: models, provider: "claude")], presets: presets)
    }

    @Test func usesTheNameTheMacListedWhenItCarriesAVersion() {
        let c = listing([RemoteModel(effortLevels: [], name: "Opus 5.6", value: "opus")])
        #expect(modelWords("opus", controls: c, provider: nil) == "Opus 5.6")
    }

    @Test func readsAnIdAsAName() {
        #expect(modelWords("claude-opus-5-6", controls: nil, provider: "claude") == "Opus 5.6")
        // A listed bare "Opus" gives way to the id's own version.
        let c = listing([RemoteModel(effortLevels: [], name: "Opus", value: "claude-opus-5-5")])
        #expect(modelWords("claude-opus-5-5", controls: c, provider: "claude") == "Opus 5.5")
    }

    @Test func keepsTheMinorVersionOfASuffixedOrDatedId() {
        #expect(modelWords("claude-opus-5-6[1m]", controls: nil, provider: "claude") == "Opus 5.6 [1m]")
        #expect(modelWords("claude-opus-5-6-20261201", controls: nil, provider: "claude") == "Opus 5.6")
        #expect(modelWords("claude-opus-5-6-20261201[1m]", controls: nil, provider: "claude") == "Opus 5.6 [1m]")
    }

    @Test func tellsAModelFromItsLongContextSelf() {
        let choices = modelChoices(["claude-opus-5-6", "claude-opus-5-6[1m]"], controls: nil, provider: "claude")
        #expect(choices.map(\.label) == ["Opus 5.6", "Opus 5.6 [1m]"])
    }

    @Test func doesNotTakeTheWindowsSizeForAVersion() {
        let c = listing([RemoteModel(effortLevels: [], name: "Opus (1M context)", value: "claude-opus-5-6[1m]")])
        #expect(modelWords("claude-opus-5-6[1m]", controls: c, provider: "claude") == "Opus 5.6 [1m]")
    }

    @Test func leavesAnotherProvidersNameAlone() {
        #expect(modelWords("gpt-6.1-sol", controls: nil, provider: "codex") == "gpt-6.1-sol")
        #expect(modelWords("opus", controls: nil, provider: nil) == "opus")
    }

    @Test func tellsTwoOpusVersionsApart() {
        let c = listing([RemoteModel(effortLevels: [], name: "Opus 5.6", value: "opus"), RemoteModel(effortLevels: [], name: "Opus 5.5", value: "claude-opus-5-5")])
        let choices = modelChoices(["opus", "claude-opus-5-5"], controls: c, provider: "claude")
        #expect(choices.map(\.label) == ["Opus 5.6", "Opus 5.5"])
        // Two that would still read the same carry their ids.
        let same = modelChoices(["opus", "claude-opus-5-6"], controls: listing([RemoteModel(effortLevels: [], name: "Opus 5.6", value: "opus")]), provider: "claude")
        #expect(same.map(\.label) == ["Opus 5.6 (opus)", "Opus 5.6 (claude-opus-5-6)"])
    }
}
