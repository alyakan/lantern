import Foundation
import LanternProtocol
import LanternSync
import LanternView
import Testing

private func card(_ labels: [String] = ["Ring", "Bar", "Tiles"]) -> JSONValue {
    .object(["title": .string("Readiness card"), "variations": .array(labels.map { .object(["label": .string($0), "width": .number(200), "height": .number(100)]) })])
}

private func said(_ d: inout VariationsDraft, _ choice: VariationsChoice) throws -> [String: Any] {
    let reply = d.answer(choice)
    let text = try #require(reply)
    return json(text)
}

private func json(_ text: String) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
}

@Suite("Reading a Variations card")
struct VariationsInputTests {
    @Test func readsTheTitleTheLabelsAndEachPicturesSize() throws {
        let view = try #require(variationsOf(card()))
        #expect(view.title == "Readiness card")
        #expect(view.versions.map(\.label) == ["Ring", "Bar", "Tiles"])
        #expect(view.versions[0].width == 200 && view.versions[0].height == 100)
    }

    @Test func aCardThatAlsoSaysWhichRunningAppShowsAVersionIsStillRead() throws {
        guard case .object(var plain) = card(["A", "B"]) else { return }
        plain["running"] = .object(["app": .string("com.example.App"), "variation": .number(1)])
        #expect(try #require(variationsOf(.object(plain))).versions.map(\.label) == ["A", "B"])
        plain["running"] = .object(["app": .string("com.example.App"), "variation": .number(1), "host": .string("192.168.1.5"), "port": .number(5000)])
        #expect(try #require(variationsOf(.object(plain))).versions.count == 2)
    }

    @Test func oneVersionOrFiveIsNotACard() {
        #expect(variationsOf(card(["A"])) == nil)
        #expect(variationsOf(card(["A", "B", "C", "D", "E"])) == nil)
        #expect(variationsOf(card(["A", "B"])) != nil)
        #expect(variationsOf(card(["A", "B", "C", "D"])) != nil)
    }

    @Test func aVersionWithNoLabelOrAnInputThatIsNotAnObjectIsNotACard() {
        #expect(variationsOf(.object(["title": .string("t"), "variations": .array([.object(["label": .string("A")]), .object(["width": .number(1)])])])) == nil)
        #expect(variationsOf(.string("nope")) == nil)
        #expect(variationsOf(nil) == nil)
        #expect(variationsOf(.object(["variations": .array([])])) == nil)
    }

    @Test func aNoteIsKeptAndASizeThatIsMissingIsZero() throws {
        let view = try #require(variationsOf(.object(["title": .string("t"), "variations": .array([.object(["label": .string("A"), "note": .string("Flat")]), .object(["label": .string("B")])])])))
        #expect(view.versions[0].note == "Flat")
        #expect(view.versions[1].note == "")
        #expect(view.versions[1].width == 0)
    }

    @Test func theCardsAreNamedAndTheyStayInTheChatNeverDockedNorSwiped() {
        #expect(variationsTool == "Variations" && knobsTool == "Knobs")
        let open = PromptItem(id: "v1", toolName: variationsTool, input: card(), state: .open, by: nil)
        #expect(!docksInPlaceOfBox(open))
        #expect(isShapeCard(variationsTool) && isShapeCard(knobsTool))
        #expect(!isShapeCard("Approval") && !isShapeCard("Bash"))
    }
}

@Suite("Pointing at a spot on a picture")
struct TapPointTests {
    private let box = CGSize(width: 300, height: 300)
    private let wide = CGSize(width: 200, height: 100)

    @Test func aWidePictureIsFittedAndCentredInASquare() {
        let r = fittedRect(container: box, image: wide)
        #expect(r == CGRect(x: 0, y: 75, width: 300, height: 150))
        #expect(fittedRect(container: box, image: CGSize(width: 100, height: 200)) == CGRect(x: 75, y: 0, width: 150, height: 300))
    }

    @Test func aTapInsideGivesItsShareOfTheWidthAndHeight() throws {
        let centre = try #require(tapPoint(container: box, image: wide, at: CGPoint(x: 150, y: 150)))
        #expect(centre.x == 0.5 && centre.y == 0.5)
        let corner = try #require(tapPoint(container: box, image: wide, at: CGPoint(x: 0, y: 75)))
        #expect(corner.x == 0 && corner.y == 0)
        let quarter = try #require(tapPoint(container: box, image: wide, at: CGPoint(x: 75, y: 112.5)))
        #expect(quarter.x == 0.25 && quarter.y == 0.25)
    }

    @Test func aTapOnTheBlankBandsOrOutsideIsNoSpot() {
        #expect(tapPoint(container: box, image: wide, at: CGPoint(x: 150, y: 50)) == nil)
        #expect(tapPoint(container: box, image: wide, at: CGPoint(x: 150, y: 230)) == nil)
        #expect(tapPoint(container: box, image: wide, at: CGPoint(x: -1, y: 150)) == nil)
    }

    @Test func aPictureWithNoSizeIsNeverPointedAtAndNeitherIsAnEmptyBox() {
        #expect(tapPoint(container: box, image: .zero, at: CGPoint(x: 1, y: 1)) == nil)
        #expect(tapPoint(container: .zero, image: wide, at: CGPoint(x: 1, y: 1)) == nil)
        #expect(tapPoint(container: box, image: wide, at: CGPoint(x: Double.nan, y: 100)) == nil)
    }
}

@Suite("Answering a Variations card")
struct VariationsAnswerTests {
    private func draft() throws -> VariationsDraft {
        VariationsDraft(view: try #require(variationsOf(card())))
    }

    @Test func useSendsTheVersionOnShow() throws {
        var d = try draft()
        d.show(2)
        let a = try said(&d, .use)
        #expect(a["choice"] as? String == "use")
        #expect(a["index"] as? Int == 2)
        #expect(a["note"] == nil && a["point"] == nil)
    }

    @Test func aTapSelectsThatVersionAndGoesWithTheAnswerAsItsShare() throws {
        var d = try draft()
        d.tap(version: 1, container: CGSize(width: 300, height: 300), image: CGSize(width: 200, height: 100), at: CGPoint(x: 75, y: 112.5))
        #expect(d.shown == 1)
        let a = try said(&d, .use)
        let point = try #require(a["point"] as? [String: Any])
        #expect(point["variation"] as? Int == 1 && point["x"] as? Double == 0.25 && point["y"] as? Double == 0.25)
    }

    @Test func aTapOnABlankBandChangesNothing() throws {
        var d = try draft()
        d.tap(version: 2, container: CGSize(width: 300, height: 300), image: CGSize(width: 200, height: 100), at: CGPoint(x: 150, y: 20))
        #expect(d.point == nil)
        #expect(d.shown == 0)
    }

    @Test func clearingTheSpotTakesItOffTheAnswer() throws {
        var d = try draft()
        d.tap(version: 0, container: CGSize(width: 300, height: 300), image: CGSize(width: 200, height: 100), at: CGPoint(x: 150, y: 150))
        d.clearPoint()
        let a = try said(&d, .none)
        #expect(a["point"] == nil)
    }

    @Test func aMixNeedsAWordAndSaysSoOtherwiseGoesWithIt() throws {
        var d = try draft()
        #expect(d.answer(.mix) == nil)
        #expect(d.hint == "Say what to mix, like “B's rows with C's corners”.")
        d.note = "   "
        #expect(d.answer(.mix) == nil)
        d.note = "  Ring with the bar's colour  "
        let a = try said(&d, .mix)
        #expect(a["choice"] as? String == "mix" && a["note"] as? String == "Ring with the bar's colour")
        #expect(a["index"] == nil)
        #expect(d.hint == nil)
    }

    @Test func noneGoesWithItsNoteWhenThereIsOne() throws {
        var d = try draft()
        let first = try said(&d, .none)
        #expect(first as NSDictionary == ["choice": "none"] as NSDictionary)
        d.note = "Too busy"
        let second = try said(&d, .none)
        #expect(second["note"] as? String == "Too busy")
    }

    @Test func showingAVersionThatIsNotThereIsIgnored() throws {
        var d = try draft()
        d.show(7)
        d.show(-1)
        #expect(d.shown == 0)
    }

    @Test func anAnsweredCardSaysWhatYouChoseInWords() {
        let labels = ["Ring", "Bar"]
        #expect(answerWords(#"{"choice":"use","index":1}"#, labels: labels) == "You picked Bar")
        #expect(answerWords(#"{"choice":"mix","note":"x"}"#, labels: labels) == "You asked for a mix")
        #expect(answerWords(#"{"choice":"none"}"#, labels: labels) == "You picked none of these")
        #expect(answerWords(#"{"choice":"use","index":9}"#, labels: labels) == "Answered")
        #expect(answerWords("not json", labels: labels) == "Answered")
        #expect(answerWords(nil, labels: labels) == "Answered")
    }
}

private func knobsCard(_ tweaks: [JSONValue]? = nil) -> JSONValue {
    let knob = { (id: String, min: Double, max: Double, dflt: Double, value: Double) -> JSONValue in
        .object(["id": .string(id), "kind": .string("number"), "min": .number(min), "max": .number(max), "default": .number(dflt), "value": .number(value)])
    }
    return .object(["title": .string("Readiness card"), "app": .string("Tweaks Example"), "tweaks": .array(tweaks ?? [knob("Card radius", 4, 32, 18, 20), knob("Spring bounce", 0, 0.6, 0.25, 0.25)])])
}

@Suite("Reading a Knobs card")
struct KnobsInputTests {
    @Test func readsTheAppsNameAndEachKnobWithItsRangeAndWhereItIs() throws {
        let view = try #require(knobsOf(knobsCard()))
        #expect(view.title == "Readiness card" && view.app == "Tweaks Example")
        #expect(view.knobs.map(\.id) == ["Card radius", "Spring bounce"])
        #expect(view.knobs[0].min == 4 && view.knobs[0].max == 32 && view.knobs[0].defaultValue == 18 && view.knobs[0].value == 20)
    }

    @Test func aKnobWithNoRealRangeIsLeftOutAndACardWithNoneIsNotACard() throws {
        let broken: JSONValue = .object(["id": .string("x"), "min": .number(5), "max": .number(5), "default": .number(5), "value": .number(5)])
        let words: JSONValue = .object(["id": .string("y"), "min": .string("a"), "max": .number(5), "default": .number(5), "value": .number(5)])
        let good = try #require(knobsOf(knobsCard()))
        #expect(try #require(knobsOf(knobsCard([broken, words] + [.object(["id": .string("ok"), "min": .number(0), "max": .number(1), "default": .number(0), "value": .number(1)])]))).knobs.map(\.id) == ["ok"])
        #expect(knobsOf(knobsCard([broken, words])) == nil)
        #expect(knobsOf(knobsCard([])) == nil)
        #expect(knobsOf(nil) == nil)
        #expect(knobsOf(.object(["title": .string("t")])) == nil)
        #expect(good.knobs.count == 2)
    }

    @Test func aValueOutsideItsRangeIsHeldInsideIt() throws {
        let out: JSONValue = .object(["id": .string("r"), "min": .number(4), "max": .number(32), "default": .number(18), "value": .number(99)])
        #expect(try #require(knobsOf(knobsCard([out]))).knobs[0].value == 32)
    }
}

@Suite("A Knobs card's picture of the app")
struct KnobsPictureTests {
    @Test func aCardSaysWhetherItsAppIsOnADeviceAndWhatToSayWithNoPicture() throws {
        #expect(try #require(knobsOf(knobsCard())).device == false)
        guard case var .object(input) = knobsCard() else { return }
        input["device"] = .bool(true)
        #expect(try #require(knobsOf(.object(input))).device)
        #expect(knobNoPicture(device: false) == "This app can't show its screen here. Watch it in the Simulator on your Mac.")
        #expect(knobNoPicture(device: true) == "This app can't show its screen here. Watch it on the device running it.")
    }

    @Test func onlyAnMp4OfASaneSizeIsPlayed() {
        let mp4 = Data([0, 0, 0, 24]) + Data("ftypisom".utf8) + Data(count: 40)
        #expect(knobClipData(mp4.base64EncodedString()) == mp4)
        #expect(knobClipData(Data([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0]).base64EncodedString()) == nil)
        #expect(knobClipData("not base64 !") == nil)
        #expect(knobClipData("") == nil)
        #expect(knobClipData((mp4 + Data(count: knobClipBytesMax)).base64EncodedString()) == nil)
    }
}

@Suite("Turning knobs")
struct KnobsDraftTests {
    private func draft() throws -> KnobsDraft { try KnobsDraft(view: #require(knobsOf(knobsCard()))) }

    @Test func startsWhereTheAppIs() throws {
        let d = try draft()
        #expect(d.value("Card radius") == 20 && d.value("Spring bounce") == 0.25)
    }

    @Test func aTurnIsHeldInsideTheRangeAndOnlyForAKnobTheCardHas() throws {
        var d = try draft()
        #expect(d.turn("Card radius", to: 99) == 32)
        #expect(d.value("Card radius") == 32)
        #expect(d.turn("Card radius", to: -5) == 4)
        #expect(d.turn("Nope", to: 1) == nil)
        #expect(d.value("Nope") == nil)
        #expect(d.turn("Card radius", to: .nan) == nil)
        #expect(d.value("Card radius") == 4)
    }

    @Test func whatTheAppSaysItHasReplacesWhatWasAskedFor() throws {
        var d = try draft()
        _ = d.turn("Card radius", to: 30)
        d.applied("Card radius", 28)
        #expect(d.value("Card radius") == 28)
    }

    @Test func keepSaysOnlyThatItKeepsSoTheValuesCanOnlyComeFromTheApp() throws {
        #expect(json(keepAnswer)["choice"] as? String == "keep" && json(keepAnswer).count == 1)
        #expect(answerWords(keepAnswer, labels: []) == "You kept the animation")
    }

    @Test func aStepIsWholeForAWideRangeAndAHundredthForANarrowOne() {
        #expect(knobStep(min: 4, max: 32) == 1)
        #expect(knobStep(min: 0, max: 0.6) == 0.01)
        #expect(knobShown(min: 4, max: 32, 18) == "18")
        #expect(knobShown(min: 0, max: 0.6, 0.3) == "0.30")
    }
}

@MainActor
@Suite("Sending a dragged knob")
struct KnobPumpTests {
    struct Gone: Error, LocalizedError {
        var errorDescription: String? { "The app is gone." }
    }

    final class Log {
        var sent: [Double] = []
        var shown: [Double] = []
        var errors: [String?] = []
        var fail = false
    }

    private func pump(_ log: Log, gate: AsyncStream<Void>? = nil) -> KnobPump {
        KnobPump(gap: .milliseconds(1), deliver: { _, value in
            log.sent.append(value)
            if let gate { for await _ in gate { break } }
            if log.fail { throw Gone() }
            return value
        }, applied: { _, now in log.shown.append(now) }, failed: { log.errors.append($0) })
    }

    @Test func aFastDragSendsTheFirstAndTheLatestNotEveryStep() async {
        let log = Log()
        let (gate, open) = AsyncStream<Void>.makeStream()
        let p = pump(log, gate: gate)
        p.turn("r", to: 1)
        // The first value is on its way (held at the gate) while the rest of the drag comes in.
        for _ in 0 ..< 5 { await Task.yield() }
        for v in [2.0, 3, 4, 5] { p.turn("r", to: v) }
        open.yield()
        open.yield()
        await p.landed()
        #expect(log.sent == [1, 5])
        // Only the latest is shown once it lands: the older answer would make the slider jump back.
        #expect(log.shown == [5])
    }

    @Test func differentKnobsAreEachSent() async {
        let log = Log()
        let p = pump(log)
        p.turn("a", to: 1)
        p.turn("b", to: 2)
        await p.landed()
        #expect(log.sent == [1, 2])
    }

    @Test func aFailureIsReportedAndRemembered() async {
        let log = Log()
        log.fail = true
        let p = pump(log)
        p.turn("a", to: 1)
        await p.landed()
        #expect(p.failed)
        #expect(log.errors == ["The app is gone."])
        log.fail = false
        p.turn("a", to: 2)
        await p.landed()
        #expect(!p.failed)
        #expect(log.errors == ["The app is gone.", nil])
    }

    @Test func landedIsImmediateWhenNothingWasTurned() async {
        let p = pump(Log())
        await p.landed()
        #expect(!p.failed)
    }
}

private func richKnobsCard() -> JSONValue {
    let knob = { (id: String, min: Double, max: Double, dflt: Double, value: Double) -> JSONValue in
        .object(["id": .string(id), "kind": .string("number"), "min": .number(min), "max": .number(max), "default": .number(dflt), "value": .number(value)])
    }
    return .object([
        "title": .string("Checklist"), "app": .string("Lantern"), "preview": .bool(true),
        "instructions": .string("  Tap Checklist at the top of a chat.  "),
        "hints": .object(["Open speed": .string("How long it takes"), "Ghost": .string("not a knob"), "Open bounce": .string("  ")]),
        "tweaks": .array([knob("Open speed", 0.1, 1, 0.5, 0.5), knob("Open bounce", 0, 0.6, 0.2, 0.2), knob("Radius", 4, 32, 18, 18)]),
        "animations": .array([
            .object([
                "name": .string("How the checklist opens"), "watch": .string("The panel under Checklist"),
                "knobs": .array([.string("Open speed"), .string("Open bounce"), .string("Gone")]),
                "choices": .array([
                    .object(["label": .string("Snappier"), "values": .object(["Open speed": .number(0.25), "Open bounce": .number(0.1), "Gone": .number(3)])]),
                    .object(["label": .string("Softer"), "values": .object(["Open speed": .number(0.8), "Open bounce": .number(0.4)])]),
                    .object(["label": .string(" "), "values": .object(["Open speed": .number(0.8)])]),
                    .object(["label": .string("Nothing"), "values": .object(["Radius": .number(9)])]),
                ]),
            ]),
            .object(["name": .string("Nobody"), "knobs": .array([.string("Gone")])]),
        ]),
    ])
}

@Suite("Reading a Knobs card's words, animations and choices")
struct KnobsAnimationTests {
    @Test func aCardWithNoAnimationsIsReadAsBeforeAndTheKnobsAreOneUnnamedStep() throws {
        let view = try #require(knobsOf(knobsCard()))
        #expect(view.instructions == "" && view.hints.isEmpty && view.animations.isEmpty && !view.preview)
        #expect(view.steps.count == 1 && view.steps[0].name == "" && view.steps[0].knobs == ["Card radius", "Spring bounce"])
    }

    @Test func theInstructionsAndHintsAreTrimmedAndOnlyForKnobsTheCardShows() throws {
        let view = try #require(knobsOf(richKnobsCard()))
        #expect(view.preview)
        #expect(view.instructions == "Tap Checklist at the top of a chat.")
        #expect(view.hints == ["Open speed": "How long it takes"])
    }

    @Test func anAnimationKeepsOnlyKnobsAndValuesTheCardShowsAndNeedsAName() throws {
        let view = try #require(knobsOf(richKnobsCard()))
        #expect(view.animations.map(\.name) == ["How the checklist opens"])
        let a = view.animations[0]
        #expect(a.knobs == ["Open speed", "Open bounce"] && a.watch == "The panel under Checklist")
        #expect(a.choices.map(\.label) == ["Snappier", "Softer"])
        #expect(a.choices[0].values == ["Open speed": 0.25, "Open bounce": 0.1])
    }

    @Test func theKnobsNoAnimationOwnsBecomeAnOtherSettingsStep() throws {
        let view = try #require(knobsOf(richKnobsCard()))
        #expect(view.steps.map(\.name) == ["How the checklist opens", "Other settings"])
        #expect(view.steps[1].knobs == ["Radius"] && view.steps[1].choices.isEmpty)
    }

    @Test func asIsComesFirstAndEveryChoiceSaysEveryKnobOfItsAnimation() throws {
        let view = try #require(knobsOf(richKnobsCard()))
        let choices = knobChoices(view.animations[0], in: view)
        #expect(choices.map(\.label) == ["As is", "Snappier", "Softer"])
        #expect(choices[0].values == ["Open speed": 0.5, "Open bounce": 0.2])
        #expect(choices[1].values == ["Open speed": 0.25, "Open bounce": 0.1])
        #expect(knobChoices(view.steps[1], in: view).isEmpty)
    }

    @Test func theChoiceThatMatchesTheKnobsIsSelectedAndBetweenIsNil() throws {
        let view = try #require(knobsOf(richKnobsCard()))
        var d = KnobsDraft(view: view)
        let choices = knobChoices(view.animations[0], in: view)
        #expect(chosenNow(choices, draft: d) == 0)
        for (id, v) in choices[1].values { _ = d.turn(id, to: v) }
        #expect(chosenNow(choices, draft: d) == 1)
        _ = d.turn("Open speed", to: 0.4)
        #expect(chosenNow(choices, draft: d) == nil)
    }

    @Test func keepSaysHowManyChangesItWillUse() throws {
        let view = try #require(knobsOf(richKnobsCard()))
        var d = KnobsDraft(view: view)
        #expect(changedCount(d) == 0 && keepWords(0) == "Keep it as it is")
        _ = d.turn("Open speed", to: 0.9)
        #expect(changedCount(d) == 1 && keepWords(1) == "Use this 1 change")
        _ = d.turn("Radius", to: 30)
        #expect(changedCount(d) == 2 && keepWords(2) == "Use these 2 changes")
        _ = d.turn("Radius", to: 18)
        #expect(changedCount(d) == 1)
    }
}
