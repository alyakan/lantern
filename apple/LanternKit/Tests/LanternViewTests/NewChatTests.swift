import LanternProtocol
import LanternView
import Testing

private let projects = [ProjectChoice(id: "/a/lantern", name: "lantern"), ProjectChoice(id: "/a/lantern-mobile", name: "lantern-mobile"), ProjectChoice(id: "/a/rayak", name: "rayak")]

@Suite("Which project a new chat starts in")
struct GuessProjectTests {
    @Test func aProjectNamedInTheWords() {
        #expect(guessProject("fix the login in rayak please", projects, last: nil)?.project.id == "/a/rayak")
        #expect(guessProject("fix the login in rayak please", projects, last: nil)?.guessed == true)
    }

    @Test func theLongestNameWins() {
        #expect(guessProject("the lantern-mobile tab bar", projects, last: nil)?.project.id == "/a/lantern-mobile")
    }

    @Test func onlyAWholeWordCounts() {
        #expect(guessProject("lanterns are nice", projects, last: "/a/rayak")?.project.id == "/a/rayak")
    }

    @Test func elseTheLastOneThenTheMacsFirst() {
        let kept = guessProject("do it", projects, last: "/a/rayak")
        #expect(kept?.project.id == "/a/rayak")
        #expect(kept?.guessed == false)
        #expect(guessProject("do it", projects, last: "/gone")?.project.id == "/a/lantern")
        #expect(guessProject("do it", [], last: nil) == nil)
    }

    @Test func caseAndPunctuationDontMatter() {
        #expect(guessProject("In Rayak, the header.", projects, last: nil)?.project.id == "/a/rayak")
    }

    @Test func theProjectItWasOpenedInByFolderOrName() {
        #expect(givenProject("/a/rayak", projects)?.id == "/a/rayak")
        // A project's page knows its name only.
        #expect(givenProject("lantern-mobile", projects)?.id == "/a/lantern-mobile")
        #expect(givenProject("gone", projects) == nil)
        #expect(givenProject("", projects) == nil)
        #expect(givenProject(nil, projects) == nil)
    }
}

private let claude = RemoteProvider(auto: true, id: "claude", name: "Claude", presets: true)
private let codex = RemoteProvider(auto: false, id: "codex", name: "Codex", presets: false)
private let opus = RemoteModel(effortLevels: ["low", "high"], name: "Opus 5.5", value: "claude-opus-5-5")
private let gpt = RemoteModel(effortLevels: [], name: "GPT-5", value: "gpt-5")
private func controls(auto: Bool = true, providers: [RemoteProvider]? = [claude, codex], accounts: [RemoteAccount]? = [RemoteAccount(id: "w", name: "Work")]) -> Controls {
    Controls(accounts: accounts, allowAuto: auto,
             models: [RemoteModels(models: [opus], provider: "claude"), RemoteModels(models: [gpt], provider: "codex")],
             presets: [RemotePreset(id: "max", name: "Max", summary: "Opus advisor")], providers: providers,
             runs: [RemoteProjectRun(folder: nil, model: "Sonnet 5.5", provider: "claude")])
}

private let all: Set<String> = ["controls", "newchatmodel", "workflow", "accounts"]

@Suite("What a new chat is started on")
struct NewChatStartTests {
    @Test func nothingChosenStartsOnAsk() {
        let s = newChatStart(NewChatPicks(), controls: controls(), project: "/a/lantern", features: all)
        #expect(s.choice == StartChoice(permissions: .ask))
        #expect(s.modelLabel == "Claude · Sonnet 5.5")
    }

    @Test func autoIsSentOnlyWhereItCanBeHad() {
        var picks = NewChatPicks()
        picks.permissions = .auto
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.permissions == .auto)
        #expect(newChatStart(picks, controls: controls(auto: false), project: nil, features: all).choice.permissions == .ask)
        #expect(newChatStart(picks, controls: controls(auto: false), project: nil, features: all).note == autoOffNote)
        picks.provider = "codex"
        let onCodex = newChatStart(picks, controls: controls(), project: nil, features: all)
        #expect(onCodex.choice.permissions == .ask)
        #expect(onCodex.note == "Codex has no Auto mode: it asks before it acts.")
    }

    @Test func aModelGoesWithItsEffortOnlyIfItTakesIt() {
        var picks = NewChatPicks()
        picks.model = "claude-opus-5-5"
        picks.effort = "high"
        let onlyClaude = controls(providers: [claude])
        let s = newChatStart(picks, controls: onlyClaude, project: nil, features: all)
        #expect(s.choice.model == "claude-opus-5-5")
        #expect(s.choice.effort == "high")
        #expect(s.modelLabel == "Opus 5.5 · High")
        picks.effort = "max"
        #expect(newChatStart(picks, controls: onlyClaude, project: nil, features: all).choice.effort == nil)
    }

    @Test func aModelFromAnotherProviderIsntSent() {
        var picks = NewChatPicks()
        picks.model = "gpt-5"
        #expect(newChatStart(picks, controls: controls(providers: [claude]), project: nil, features: all).choice.model == nil)
        picks.provider = "codex"
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.model == "gpt-5")
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all.subtracting(["newchatmodel"])).choice.model == nil)
    }

    @Test func aPresetGoesOnlyWhereThereArePresets() {
        var picks = NewChatPicks()
        picks.preset = "max"
        let s = newChatStart(picks, controls: controls(), project: nil, features: all)
        #expect(s.choice.preset == "max")
        #expect(s.modelLabel == "Claude · Max")
        picks.provider = "codex"
        let codexStart = newChatStart(picks, controls: controls(), project: nil, features: all)
        #expect(codexStart.choice.preset == nil)
        #expect(codexStart.choice.provider == "codex")
        #expect(codexStart.modelLabel == "Codex · Usual model")
    }

    @Test func stepByStepOnlyOnAMacThatCanStartIt() {
        var picks = NewChatPicks()
        picks.workflow = .steps
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.workflow == .steps)
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all.subtracting(["workflow"])).choice.workflow == nil)
    }

    @Test func anAccountOnlyForClaudeOnAMacThatListsThem() {
        var picks = NewChatPicks()
        picks.account = "w"
        let s = newChatStart(picks, controls: controls(providers: [claude]), project: nil, features: all)
        #expect(s.choice.account == "w")
        #expect(s.modelLabel == "Work · Sonnet 5.5")
        picks.provider = "codex"
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.account == nil)
        picks.provider = nil
        // The project runs on Claude, so its account goes.
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.account == "w")
        // With several providers, none chosen, and a Mac that doesn't say where the project runs: it isn't known to be Claude.
        var silent = controls()
        silent.runs = nil
        #expect(newChatStart(picks, controls: silent, project: nil, features: all).choice.account == nil)
        picks.account = "gone"
        #expect(newChatStart(picks, controls: controls(providers: [claude]), project: nil, features: all).choice.account == nil)
    }

    @Test func aMacWithoutControlsIsSentNothingChosen() {
        var picks = NewChatPicks()
        picks.permissions = .auto
        #expect(newChatStart(picks, controls: nil, project: nil, features: []).choice == StartChoice())
    }

    @Test func theModelsAreWhereItRunsOnly() {
        // Only Claude Code to offer (or a Mac that doesn't say): Claude's models.
        #expect(newChatModels(controls(providers: nil), provider: nil, features: all).map(\.value) == ["claude-opus-5-5"])
        #expect(newChatModels(controls(providers: [claude]), provider: nil, features: all).map(\.value) == ["claude-opus-5-5"])
        #expect(newChatModels(controls(), provider: "codex", features: all).map(\.value) == ["gpt-5"])
        // With several providers and none chosen, where the project runs is the Mac's to know: no models.
        #expect(newChatModels(controls(), provider: nil, features: all).isEmpty)
        #expect(newChatModels(controls(providers: nil), provider: nil, features: []).isEmpty)
    }

    @Test func choosingAProviderLetsGoOfWhatItCantTake() {
        var picks = NewChatPicks()
        picks.permissions = .auto
        picks.preset = "max"
        picks.model = "claude-opus-5-5"
        picks.effort = "high"
        let after = picks.choosingProvider("codex", controls: controls())
        #expect(after.provider == "codex")
        // Ask or Auto is kept for going back; where there is no Auto, Ask is what is sent.
        #expect(after.permissions == .auto)
        #expect(newChatStart(after, controls: controls(), project: nil, features: all).choice.permissions == .ask)
        #expect(after.preset == nil)
        #expect(after.model == nil)
        #expect(after.effort == nil)
    }

    @Test func aModelAndAPresetAreTwoWaysToSayTheSameThing() {
        var picks = NewChatPicks()
        picks.preset = "max"
        picks = picks.choosingModel("claude-opus-5-5")
        #expect(picks.preset == nil)
        picks.effort = "high"
        picks = picks.choosingPreset("max")
        #expect(picks.model == nil)
        #expect(picks.effort == nil)
    }
}

@Suite("The new chat's models carry their versions")
struct NewChatModelNameTests {
    @Test func aBareOpusFromAnOlderMacIsReadFromItsIdAndTwoAreToldApart() {
        let models = RemoteModels(models: [RemoteModel(effortLevels: [], name: "Opus", value: "claude-opus-5-6"),
                                           RemoteModel(effortLevels: [], name: "Opus", value: "claude-opus-5-5"),
                                           RemoteModel(effortLevels: [], name: "Sonnet 5.5", value: "sonnet")], provider: "claude")
        let controls = Controls(allowAuto: true, models: [models], presets: [])
        let names = newChatModels(controls, provider: nil, features: ["newchatmodel"]).map(\.name)
        #expect(names == ["Opus 5.6", "Opus 5.5", "Sonnet 5.5"])
    }
}

private let antigravity = RemoteProvider(auto: false, id: "antigravity", name: "Antigravity", presets: false)
private let haiku = RemoteModel(effortLevels: [], name: "Haiku 5.5", value: "claude-haiku-5-5")
private let sonnet = RemoteModel(effortLevels: ["low", "high"], name: "Sonnet 5.5", value: "claude-sonnet-5-5")
private let lantern = "/a/lantern", rayak = "/a/rayak"

/// Two agents and Antigravity; `lantern` runs on Antigravity, every other project on Claude.
private func mixed(models: [RemoteModel] = [opus, sonnet, haiku], presets: [RemotePreset] = [RemotePreset(id: "default", name: "Standard", summary: "One model"), RemotePreset(id: "max", name: "Max", summary: "Opus advisor")]) -> Controls {
    Controls(accounts: [RemoteAccount(id: "w", name: "Work")], allowAuto: true,
             models: [RemoteModels(models: models, provider: "claude"), RemoteModels(models: [gpt], provider: "codex")],
             presets: presets, providers: [claude, codex, antigravity],
             runs: [RemoteProjectRun(folder: nil, model: "Sonnet 5.5", provider: "claude"),
                    RemoteProjectRun(folder: lantern, model: "gemini-4-neon", provider: "antigravity")])
}

private func panel(_ picks: NewChatPicks, _ controls: Controls? = mixed(), _ project: String? = rayak, _ features: Set<String> = all) -> NewChatPanel {
    newChatPanel(picks, controls: controls, project: project, features: features)
}

private func start(_ picks: NewChatPicks, _ controls: Controls? = mixed(), _ project: String? = rayak, _ features: Set<String> = all) -> NewChatStart {
    newChatStart(picks, controls: controls, project: project, features: features)
}

private func choose(_ choices: NewChatPick..., from picks: NewChatPicks = NewChatPicks(), on controls: Controls? = mixed(), project: String? = rayak) -> NewChatPicks {
    choices.reduce(picks) { $0.choosing($1, controls: controls, project: project) }
}

/// Every word the sheet shows for these picks.
private func words(_ picks: NewChatPicks, _ project: String?) -> String {
    let p = panel(picks, mixed(), project)
    let rows = p.accounts + p.models + p.older + p.presets + p.efforts
    return (rows.flatMap { [$0.title, $0.detail ?? ""] } + [p.note ?? "", start(picks, mixed(), project).modelLabel]).joined(separator: "|")
}

@Suite("What the sheet says for the agent chosen")
struct NewChatAgentWordsTests {
    @Test func nothingChosenNeverNamesAnotherAgentsModel() {
        let picks = choose(.agent("claude"), project: lantern)
        let shown = words(picks, lantern)
        #expect(!shown.contains("gemini"))
        #expect(!shown.contains("Antigravity"))
        #expect(panel(picks, mixed(), lantern).models.first == NewChatRow(pick: .usual, title: "Your usual model", detail: "As set on your Mac", selected: true))
        #expect(start(picks, mixed(), lantern).modelLabel == "Claude · Usual model")
    }

    @Test func theProjectsOwnAgentIsChosenToBeginWithAndItsUsualModelNamed() {
        let p = panel(NewChatPicks(), mixed(), lantern)
        #expect(p.agents.map(\.title) == ["Claude", "Codex", "Antigravity"])
        #expect(p.agents.filter(\.selected).map(\.title) == ["Antigravity"])
        #expect(start(NewChatPicks(), mixed(), lantern).modelLabel == "Antigravity · gemini-4-neon")
        let q = panel(NewChatPicks())
        #expect(q.agents.filter(\.selected).map(\.title) == ["Claude"])
        // The usual model is one of the listed ones: one row, ticked and marked, never a second row of the same name.
        #expect(q.models.map(\.title) == ["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"])
        #expect(q.models[1] == NewChatRow(pick: .model("claude-sonnet-5-5"), title: "Sonnet 5.5", detail: "This project's usual", selected: true))
        #expect(q.models.filter(\.selected).count == 1)
    }

    @Test func aUsualPresetHasARowOfItsOwn() {
        var max = mixed()
        max.runs = [RemoteProjectRun(folder: nil, model: "Max", provider: "claude")]
        let p = panel(NewChatPicks(), max)
        #expect(p.models.first == NewChatRow(pick: .usual, title: "Max", detail: "This project's usual", selected: true))
        #expect(p.models.count == 4)
        #expect(p.efforts.isEmpty)
    }

    @Test func anEffortForTheUsualModelTakesThatModelWithIt() {
        var high = mixed()
        high.runs = [RemoteProjectRun(effort: "high", folder: nil, model: "Sonnet 5.5", provider: "claude")]
        #expect(panel(NewChatPicks(), high).models[1].detail == "This project's usual")
        #expect(panel(NewChatPicks(), high).efforts.map(\.title) == ["Usual: High", "Low", "High"])
        let picks = choose(.effort("low"), on: high)
        #expect(start(picks, high).choice == StartChoice(permissions: .ask, provider: "claude", model: "claude-sonnet-5-5", effort: "low"))
        #expect(start(picks, high).modelLabel == "Claude · Sonnet 5.5 · Low")
        #expect(panel(picks, high).models.filter(\.selected).map(\.title) == ["Sonnet 5.5"])
        // Nothing of it stays unsaid once a preset takes over.
        #expect(start(choose(.preset("max"), from: picks, on: high), high).choice == StartChoice(permissions: .ask, preset: "max", provider: "claude"))
    }

    @Test func aModelOfTheProjectsOwnAgentIsOnePickAndGoesWithItsAgent() {
        // The Mac refuses a model with no agent named when it has several.
        let picks = choose(.model("claude-opus-5-5"))
        #expect(start(picks).choice.provider == "claude")
        #expect(start(picks).choice.model == "claude-opus-5-5")
        #expect(start(picks).modelLabel == "Claude · Opus 5.5")
        // The words then point at a project on another agent: what was chosen stays.
        #expect(start(picks, mixed(), lantern).choice.provider == "claude")
        #expect(start(picks, mixed(), lantern).choice.model == "claude-opus-5-5")
    }

    @Test func nothingChosenSendsNoAgent() {
        #expect(start(NewChatPicks()).choice == StartChoice(permissions: .ask))
        #expect(start(NewChatPicks(), mixed(), lantern).choice == StartChoice(permissions: .ask))
    }

    @Test func aProjectOnAnAgentWithoutAutoSaysAsk() {
        var picks = NewChatPicks()
        picks.permissions = .auto
        let s = start(picks, mixed(), lantern)
        #expect(s.choice.permissions == .ask)
        #expect(s.note == "Antigravity has no Auto mode: it asks before it acts.")
        #expect(start(picks).choice.permissions == .auto)
    }

    @Test func presetsAndAccountsOnlyUnderAnAgentThatHasThem() {
        #expect(panel(NewChatPicks()).presets.map(\.title) == ["Standard", "Max"])
        #expect(panel(NewChatPicks()).presets.map(\.detail) == ["One model", "Opus advisor"])
        #expect(panel(NewChatPicks()).accounts.map(\.title) == ["Default login", "Work"])
        let other = panel(NewChatPicks(), mixed(), lantern)
        #expect(other.presets.isEmpty)
        #expect(other.accounts.isEmpty)
        // A Claude account chosen, then another agent: neither shown, said nor sent.
        let picks = choose(.account("w"), .agent("codex"))
        #expect(panel(picks).accounts.isEmpty)
        #expect(!start(picks).modelLabel.contains("Work"))
        #expect(start(picks).choice.account == nil)
    }

    @Test func aPresetOnlyWithStandardToOfferIsNoChoice() {
        let only = mixed(presets: [RemotePreset(id: "default", name: "Standard", summary: "One model")])
        #expect(panel(NewChatPicks(), only).presets.isEmpty)
    }

    @Test func theUsualModelAModelAndAPresetAreOneChoice() {
        var picks = choose(.preset("max"))
        #expect(panel(picks).presets.filter(\.selected).map(\.title) == ["Max"])
        #expect(panel(picks).models.filter(\.selected).isEmpty)
        #expect(start(picks).modelLabel == "Claude · Max")
        picks = choose(.model("claude-opus-5-5"), from: picks)
        #expect(panel(picks).presets.filter(\.selected).isEmpty)
        picks = choose(.preset("max"), .usual, from: picks)
        #expect(panel(picks).models.filter(\.selected).map(\.title) == ["Sonnet 5.5"])
        #expect(start(picks).choice.preset == nil)
        #expect(start(picks).choice.model == nil)
    }

    @Test func effortOnlyForAModelThatHasItAndKeptAcrossThoseThatDo() {
        #expect(panel(NewChatPicks(), mixed(), lantern).efforts.isEmpty)
        var picks = choose(.model("claude-opus-5-5"), .effort("high"))
        #expect(panel(picks).efforts.map(\.title) == ["Default", "Low", "High"])
        #expect(panel(picks).efforts.filter(\.selected).map(\.title) == ["High"])
        #expect(start(picks).modelLabel == "Claude · Opus 5.5 · High")
        picks = choose(.model("claude-sonnet-5-5"), from: picks)
        #expect(start(picks).choice.effort == "high")
        picks = choose(.model("claude-haiku-5-5"), from: picks)
        #expect(panel(picks).efforts.isEmpty)
        #expect(start(picks).choice.effort == nil)
        #expect(start(picks).modelLabel == "Claude · Haiku 5.5")
    }

    @Test func goingToAnotherAgentAndBackKeepsWhatWasChosenThere() {
        var picks = choose(.model("claude-opus-5-5"), .effort("high"), .agent("codex"))
        #expect(start(picks).choice == StartChoice(permissions: .ask, provider: "codex"))
        picks = choose(.model("gpt-5"), .agent("claude"), from: picks)
        #expect(start(picks).choice.model == "claude-opus-5-5")
        #expect(start(picks).choice.effort == "high")
        picks = choose(.agent("codex"), from: picks)
        #expect(start(picks).choice.model == "gpt-5")
    }

    @Test func choosingTheAgentAlreadyChosenChangesNothing() {
        let picks = choose(.model("claude-opus-5-5"))
        #expect(choose(.agent("claude"), from: picks) == picks)
    }

    @Test func onlyFourModelsAndTheRestAPageFurther() {
        let many = (1 ... 8).map { RemoteModel(effortLevels: [], name: "Model \($0)", value: "m\($0)") }
        let p = panel(NewChatPicks(), mixed(models: many))
        #expect(p.models.count == 4)
        #expect(p.models.first?.pick == .usual)
        #expect(p.older.map(\.title) == ["Model 4", "Model 5", "Model 6", "Model 7", "Model 8"])
    }

    @Test func theButtonNamesTheModelAndOnlyWhatIsUnusualBesidesIt() {
        #expect(start(NewChatPicks()).short == "Sonnet 5.5")
        #expect(start(NewChatPicks()).besides == nil)
        var picks = choose(.effort("high"), from: choose(.model("claude-opus-5-5")))
        #expect(start(picks).short == "Opus 5.5 · High")
        picks = choose(.account("w"), from: picks)
        picks.workflow = .steps
        #expect(start(picks).besides == "Work · Cards")
        #expect(start(choose(.preset("max"))).short == "Max preset")
        // Its model isn't known: the agent is named, never "Usual model".
        #expect(start(choose(.agent("codex"))).short == "Codex")
    }

    @Test func aMacThatDoesntSayWhereAProjectRunsStartsOnYourUsualAgent() {
        var silent = mixed()
        silent.runs = nil
        let p = panel(NewChatPicks(), silent)
        #expect(p.agents.map(\.title) == ["Your usual agent", "Claude", "Codex", "Antigravity"])
        #expect(p.agents.filter(\.selected).map(\.pick) == [.agent(nil)])
        #expect(p.models.isEmpty || p.models.map(\.pick) == [.usual])
        #expect(start(NewChatPicks(), silent).modelLabel == "Your usual agent")
        // Back to it after choosing another.
        let back = choose(.agent("codex"), .agent(nil), on: silent)
        #expect(start(back, silent).choice.provider == nil)
    }

    @Test func aPresetUnderYourUsualAgentIsKeptAsUnderANamedOne() {
        var silent = mixed()
        silent.runs = nil
        let max = choose(.preset("max"), on: silent)
        func ticked(_ picks: NewChatPicks) -> [String] { panel(picks, silent).presets.filter(\.selected).map(\.title) }
        #expect(ticked(max) == ["Max"])
        // The ticked row, tapped again.
        let again = choose(.agent(nil), from: max, on: silent)
        #expect(ticked(again) == ["Max"])
        #expect(start(again, silent).choice.preset == "max")
        // To another agent, which gets none of it, and back.
        let codex = choose(.agent("codex"), from: max, on: silent)
        #expect(start(codex, silent).choice.preset == nil)
        let back = choose(.agent(nil), from: codex, on: silent)
        #expect(ticked(back) == ["Max"])
        #expect(start(back, silent).choice == StartChoice(permissions: .ask, preset: "max"))
    }

    @Test func anOlderMacWithOnlyClaudeAndNoModels() {
        let old = Controls(allowAuto: true, presets: [RemotePreset(id: "max", name: "Max", summary: "Opus advisor")])
        let p = panel(NewChatPicks(), old, rayak, ["controls"])
        #expect(p.agents.isEmpty)
        #expect(p.accounts.isEmpty)
        #expect(p.models.map(\.title) == ["Your usual model"])
        #expect(p.presets.map(\.title) == ["Max"])
        #expect(start(NewChatPicks(), old, rayak, ["controls"]).modelLabel == "Your usual model")
        let picks = choose(.preset("max"), on: old)
        #expect(start(picks, old, rayak, ["controls"]).choice == StartChoice(permissions: .ask, preset: "max"))
    }

    @Test func nothingToChooseIsAnEmptyPanel() {
        let bare = Controls(allowAuto: true, presets: [])
        #expect(panel(NewChatPicks(), bare, rayak, ["controls"]).isEmpty)
        #expect(panel(NewChatPicks(), nil, rayak, []).isEmpty)
        // A Mac that can't take controls at all.
        #expect(panel(NewChatPicks(), mixed(), rayak, []).isEmpty)
    }

    @Test func anAgentWithNoListedModelsSaysSo() {
        let p = panel(choose(.agent("antigravity")))
        #expect(p.models.isEmpty)
        #expect(p.note == "Your Mac didn't list models for Antigravity, so it uses your usual one.")
    }

    @Test func thePlaceholderNamesWhoWillDoIt() {
        #expect(newChatPlaceholder(NewChatPicks(), controls: mixed(), project: rayak) == "What should Claude do?")
        #expect(newChatPlaceholder(NewChatPicks(), controls: mixed(), project: lantern) == "What should Antigravity do?")
        #expect(newChatPlaceholder(NewChatPicks(), controls: nil, project: nil) == "What should Claude do?")
        var silent = mixed()
        silent.runs = nil
        #expect(newChatPlaceholder(NewChatPicks(), controls: silent, project: nil) == "What should the agent work on?")
    }
}
