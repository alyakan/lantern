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
