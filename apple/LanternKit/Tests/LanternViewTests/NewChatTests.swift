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
        #expect(s.summary == "Chat · Ask · Sonnet 5.5")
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
        #expect(s.summary == "Chat · Ask · Opus 5.5, High")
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
        #expect(s.summary == "Chat · Ask · Max")
        picks.provider = "codex"
        let codexStart = newChatStart(picks, controls: controls(), project: nil, features: all)
        #expect(codexStart.choice.preset == nil)
        #expect(codexStart.choice.provider == "codex")
        #expect(codexStart.summary == "Codex · Chat · Ask")
    }

    @Test func stepByStepOnlyOnAMacThatCanStartIt() {
        var picks = NewChatPicks()
        picks.workflow = .steps
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.workflow == .steps)
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all.subtracting(["workflow"])).choice.workflow == nil)
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all.subtracting(["workflow"])).summary == "Ask · Sonnet 5.5")
    }

    @Test func anAccountOnlyForClaudeOnAMacThatListsThem() {
        var picks = NewChatPicks()
        picks.account = "w"
        let s = newChatStart(picks, controls: controls(providers: [claude]), project: nil, features: all)
        #expect(s.choice.account == "w")
        #expect(s.summary == "Work · Chat · Ask · Sonnet 5.5")
        picks.provider = "codex"
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.account == nil)
        picks.provider = nil
        // With several providers and none chosen, it isn't known to run on Claude Code.
        #expect(newChatStart(picks, controls: controls(), project: nil, features: all).choice.account == nil)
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
        #expect(after.permissions == .ask)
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
