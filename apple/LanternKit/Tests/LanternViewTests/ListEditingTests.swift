@testable import LanternView
import Foundation
import Testing

/// A bullet as the box holds one it wrote (see markerSpace).
private let dot = "•\u{2004}"
/// The same text with the box's marker spaces shown as plain ones.
private func plain(_ text: String) -> String { text.replacingOccurrences(of: "\u{2004}", with: " ") }
/// Box text: a "• " at a line's start is one the box wrote.
private func box(_ text: String) -> String {
    text.components(separatedBy: "\n").map { line in
        let indent = line.prefix { $0 == " " }
        let rest = line.dropFirst(indent.count)
        return rest.hasPrefix("• ") ? indent + dot + rest.dropFirst(2) : line
    }.joined(separator: "\n")
}

/// Text with the cursor written as "|" (or a selection as "[" and "]").
private func split(_ marked: String) -> (text: String, from: Int, to: Int) {
    var text: [Character] = []
    var from = -1, to = -1
    for c in marked {
        switch c {
        case "|": (from, to) = (text.count, text.count)
        case "[": from = text.count
        case "]": to = text.count
        default: text.append(c)
        }
    }
    if from < 0 { (from, to) = (text.count, text.count) }
    return (box(String(text)), from, to)
}

private func marked(_ text: String, _ from: Int, _ to: Int) -> String {
    var chars = Array(plain(text))
    if from == to {
        chars.insert("|", at: from)
    } else {
        chars.insert("]", at: to)
        chars.insert("[", at: from)
    }
    return String(chars)
}

/// Puts `typed` where the cursor is (over the selection), as one change to the box, and applies what the rules say.
private func type(_ typed: String, into before: String) -> (String, ListAnnouncement?) {
    let b = split(before)
    var chars = Array(b.text)
    chars.replaceSubrange(b.from ..< b.to, with: Array(typed))
    let caret = b.from + typed.count
    let now = String(chars)
    guard let edit = listTyping(old: b.text, new: now, caret: caret) else { return (marked(now, caret, caret), nil) }
    return (marked(edit.text, edit.from, edit.to), edit.announce)
}

private func typed(_ s: String, into before: String) -> String { type(s, into: before).0 }

/// Types one character at a time, as a person does.
private func keys(_ s: String, into before: String = "|") -> String {
    s.reduce(before) { typed(String($1), into: $0) }
}

private func backspace(_ before: String) -> (String, ListAnnouncement?) {
    let b = split(before)
    var chars = Array(b.text)
    let from = b.from == b.to ? b.from - 1 : b.from
    chars.removeSubrange(from ..< b.to)
    let now = String(chars)
    guard let edit = listTyping(old: b.text, new: now, caret: from) else { return (marked(now, from, from), nil) }
    return (marked(edit.text, edit.from, edit.to), edit.announce)
}

private func toggle(_ kind: ListKind, _ before: String) -> (String, ListAnnouncement?) {
    let b = split(before)
    let edit = listToggle(text: b.text, from: b.from, to: b.to, kind: kind)
    return (marked(edit.text, edit.from, edit.to), edit.announce)
}

@Suite struct ListStarting {
    @Test func dashAndStarStartABulletedList() {
        #expect(type(" ", into: "-|") == ("• |", .bulleted))
        #expect(type(" ", into: "*|") == ("• |", .bulleted))
        #expect(keys("- milk") == "• milk|")
        #expect(keys("* milk") == "• milk|")
        #expect(typed(" ", into: "words\n-|") == "words\n• |")
    }

    @Test func oneStartsANumberedList() {
        #expect(type(" ", into: "1.|") == ("1. |", .numbered))
        #expect(type(" ", into: "1)|") == ("1) |", .numbered))
        #expect(keys("1. milk") == "1. milk|")
    }

    @Test func onlyAtTheStartOfALine() {
        #expect(keys("a - b") == "a - b|")
        #expect(keys("2 * 3") == "2 * 3|")
        #expect(typed(" ", into: "see -|") == "see - |")
        #expect(keys("-b") == "-b|")
        #expect(keys("-") == "-|")
        #expect(keys("--- ") == "--- |")
    }

    @Test func aYearIsNotAList() {
        #expect(type(" ", into: "2026.|") == ("2026. |", nil))
        #expect(typed("\n", into: "2026. a good year|") == "2026. a good year\n|")
    }

    @Test func pastedTextStaysAsPasted() {
        for pasted in [" * Copyright (c) 2026\n * All rights reserved", "  * p = 1;", "- a\n- b", "* a\n  * b", "1. a\n1. b\n1. c", "• from a page\n• and another", "- "] {
            #expect(listTyping(old: "", new: pasted, caret: pasted.count) == nil, "\(pasted)")
            #expect(listTyping(old: "see:\n", new: "see:\n" + pasted, caret: 5 + pasted.count) == nil, "\(pasted)")
        }
        #expect(sentList(" * Copyright\n  * p = 1;\n• kept\n- kept") == " * Copyright\n  * p = 1;\n• kept\n- kept")
    }

    @Test func aSpaceThatReplacesSomethingIsNotATypedMarker() {
        #expect(listTyping(old: "-ab", new: "- ", caret: 2) == nil)
    }

    @Test func textAlreadyThereIsLeftAlone() {
        // Deleting what was before "- " doesn't make it a list: only what is typed or pasted does.
        #expect(backspace("x|- a").0 == "|- a")
        #expect(typed("!", into: "- a|") == "- a!|")
    }

    @Test func nothingInATerminalACommandOrACodeFence() {
        #expect(keys("!- a") == "!- a|")
        #expect(keys("/cmd\n- a") == "/cmd\n- a|")
        #expect(typed(" ", into: "```\n-|") == "```\n- |")
        #expect(typed("\n", into: "```\n• a|") == "```\n• a\n|")
        #expect(typed(" ", into: "```\nx\n```\n-|") == "```\nx\n```\n• |")
    }
}

@Suite struct ListReturning {
    @Test func startsTheNextItem() {
        #expect(typed("\n", into: "• a|") == "• a\n• |")
        #expect(typed("\n", into: "1. a|") == "1. a\n2. |")
        #expect(typed("\n", into: "1) a|") == "1) a\n2) |")
        #expect(typed("\n", into: "  • a|") == "  • a\n  • |")
        #expect(typed("\n", into: "- a|") == "- a\n- |")
    }

    @Test func splitsAnItemInTwo() {
        #expect(typed("\n", into: "• ab|cd") == "• ab\n• |cd")
        #expect(typed("\n", into: "1. ab|\n2. z") == "1. ab\n2. |\n3. z")
        #expect(typed("\n", into: "• |b") == "• \n• |b")
    }

    @Test func anEmptyItemEndsTheList() {
        #expect(type("\n", into: "• a\n• |") == ("• a\n|", .ended))
        #expect(type("\n", into: "1. a\n2. |") == ("1. a\n|", .ended))
        #expect(type("\n", into: "• |") == ("|", .ended))
        #expect(typed("\n", into: "• a\n• |\nafter") == "• a\n|\nafter")
    }

    @Test func atTheStartOfALineItIsJustAReturn() {
        #expect(typed("\n", into: "|• a") == "\n|• a")
        #expect(typed("\n", into: "plain|") == "plain\n|")
    }

    @Test func autocorrectWithTheReturnStillCounts() {
        // The keyboard replaces the word and adds the line in one change.
        let edit = listTyping(old: "• teh", new: "• the\n", caret: 6)
        #expect(edit?.text == "• the\n• ")
        #expect(edit?.from == 8)
    }

    @Test func aListThatDidNotStartAtOneIsNotContinued() {
        #expect(typed("\n", into: "5. five|") == "5. five\n|")
    }

    @Test func emojiBeforeAndInsideItems() {
        #expect(typed("\n", into: "🙂 hi\n• 🎉👨‍👩‍👧 party|") == "🙂 hi\n• 🎉👨‍👩‍👧 party\n• |")
        #expect(keys("- 🎉", into: "👍\n|") == "👍\n• 🎉|")
    }
}

/// Return taken by the box's text view, in the same step as the key: the text and the cursor it asks for, from the field's own
/// text and selection.
@Suite struct ListReturnKey {
    private func press(_ before: String) -> String? {
        let b = split(before)
        return listReturn(text: b.text, selection: fieldRange(from: b.from, to: b.to, in: b.text)).map { marked($0.text, $0.from, $0.to) }
    }

    @Test func onAListLineItIsTheBoxs() {
        #expect(press("• a|") == "• a\n• |")
        #expect(press("1. a|") == "1. a\n2. |")
        #expect(press("• 🎉👨‍👩‍👧 “two” 👍🏽|") == "• 🎉👨‍👩‍👧 “two” 👍🏽\n• |")
        #expect(press("• a[bc]d") == "• a\n• |d")
        #expect(press("• a\n• |") == "• a\n|")
        #expect(press("1. a\n2. |\nafter") == "1. a\n|\nafter")
    }

    @Test func elsewhereTheKeyKeepsItsOwnMeaning() {
        for before in ["|", "plain|", "|• a", "5. five|", "!- a|", "/x\n- a|", "```\n• a|"] {
            #expect(press(before) == nil, "\(before)")
        }
    }

    @Test func aSelectionThatIsNotInTheTextIsNotMeasured() {
        #expect(listReturn(text: "• a", selection: NSRange(location: 9, length: 0)) == nil)
        #expect(listReturn(text: "• a", selection: NSRange(location: NSNotFound, length: 0)) == nil)
    }
}

/// What goes to the Mac: the words in the box, and the pastes held above it.
@Suite struct ListSendingHeld {
    @Test func aHeldPasteGoesAsItWasPasted() {
        // Its empty last item is part of what was pasted.
        #expect(outgoingMessage(text: "see", held: ["• a\n• "], command: false) == "• a\n•\n\nsee")
        #expect(outgoingMessage(text: "", held: ["1. a\n2. "], command: false) == "1. a\n2.")
        // A card cut from the box keeps none of the box's own marker spaces.
        #expect(outgoingMessage(text: "", held: [box("• a\n• b")], command: false) == "- a\n- b")
    }

    @Test func theBoxsOwnEmptyItemStillDoesNotGo() {
        #expect(outgoingMessage(text: box("• a\n• "), held: [], command: false) == "- a")
        #expect(outgoingMessage(text: box("• a\n• "), held: ["x"], command: false) == "x\n\n- a")
        // A command takes no held paste with it.
        #expect(outgoingMessage(text: "!ls", held: ["x"], command: true) == "!ls")
    }
}

/// The "+" menu's two lists, asked for with whatever the field holds at that moment.
@Suite struct ListMenu {
    @Test func aKeyboardStillComposingIsLeftAlone() {
        // Japanese or Chinese letters not yet made into words: rewriting the text now would break them.
        #expect(listMenuEdit(text: "にほn", selection: NSRange(location: 3, length: 0), kind: .bullet, composing: true) == nil)
        #expect(listMenuEdit(text: "a", selection: nil, kind: .number, composing: true) == nil)
    }

    @Test func itTakesTheSelectedLineAndWithNoCursorTheLastOne() {
        #expect(listMenuEdit(text: "a\nb", selection: NSRange(location: 1, length: 0), kind: .bullet, composing: false)?.text == box("• a\nb"))
        #expect(listMenuEdit(text: "a\nb", selection: nil, kind: .bullet, composing: false)?.text == box("a\n• b"))
        // A cursor left from a longer text is no place in this one.
        #expect(listMenuEdit(text: "a\nb", selection: NSRange(location: 9, length: 0), kind: .bullet, composing: false)?.text == box("a\n• b"))
    }
}

@Suite struct ListBackspacing {
    @Test func afterAMarkerRemovesTheMarkerNotTheLine() {
        #expect(backspace("a\n• |milk") == ("a\n|milk", .ended))
        #expect(backspace("1. |milk").0 == "|milk")
        #expect(backspace("a\n• |") == ("a\n|", .ended))
        #expect(backspace("• a\n  • |b").0 == "• a\n|b")
    }

    @Test func anywhereElseIsAnOrdinaryDelete() {
        #expect(backspace("• mi|").0 == "• m|")
        #expect(backspace("• a\n|• b").0 == "• a|• b")
        #expect(backspace("a |b").0 == "a|b")
    }
}

@Suite struct ListNumbering {
    @Test func deletingAnItemRenumbersTheRest() {
        #expect(typed("", into: "1. a\n[2. b\n]3. c") == "1. a\n|2. c")
        #expect(typed("", into: "[1. a\n]2. b\n3. c") == "|1. b\n2. c")
        #expect(typed("", into: "words\n[1. a\n]2. b") == "words\n|1. b")
    }

    @Test func pastingAnItemInTheMiddleRenumbers() {
        #expect(typed("7. new\n", into: "1. a\n|2. b") == "1. a\n2. new\n|3. b")
    }

    @Test func markersThatGrowKeepTheCursorInPlace() {
        let nine = (1 ... 9).map { "\($0). x" }.joined(separator: "\n")
        #expect(typed("\n", into: nine + "|") == nine + "\n10. |")
        #expect(typed("\n", into: "1. a|\n" + (2 ... 9).map { "\($0). x" }.joined(separator: "\n")).hasPrefix("1. a\n2. |\n3. x"))
    }

    @Test func listsSeparatedByABlankLineRestart() {
        #expect(typed("\n", into: "1. a\n\n1. b|") == "1. a\n\n1. b\n2. |")
        // Ending a list in the middle of one leaves two, the second starting over.
        #expect(typed("\n", into: "1. a\n2. |\n3. c") == "1. a\n|\n1. c")
    }

    @Test func joiningTwoListsNumbersThemAsOne() {
        #expect(backspace("1. a\n\n|1. b").0 == "1. a\n|2. b")
    }

    @Test func numbersNotStartingAtOneAreLeftAlone() {
        #expect(typed("x", into: "3. three|\n4. four") == "3. threex|\n4. four")
        #expect(typed("3. a\n4. b", into: "|") == "3. a\n4. b|")
    }

    @Test func aChangeTheRulesMadeChangesNothingMore() {
        for before in ["• a|", "1. a\n2. |\n3. c", "-|", "1. a|\n2. b"] {
            let b = split(before)
            let now = typed(before == "-|" ? " " : "\n", into: before)
            let after = split(now)
            #expect(listTyping(old: b.text, new: after.text, caret: after.from) == nil || listTyping(old: after.text, new: after.text, caret: after.from) == nil)
            #expect(listTyping(old: after.text, new: after.text, caret: after.from) == nil)
        }
        #expect(listTyping(old: "• a\n", new: "• a\n• ", caret: 6) == nil)
    }
}

@Suite struct ListToggling {
    @Test func turnsTheLineIntoAnItem() {
        #expect(toggle(.bullet, "mi|lk") == ("• mi|lk", .bulleted))
        #expect(toggle(.number, "mi|lk") == ("1. mi|lk", .numbered))
        #expect(toggle(.bullet, "|") == ("• |", .bulleted))
        #expect(toggle(.bullet, "|milk").0 == "• |milk")
        #expect(toggle(.bullet, "a\nb|\nc").0 == "a\n• b|\nc")
    }

    @Test func turnsEveryLineTheSelectionTouches() {
        #expect(toggle(.bullet, "a[a\nbb\nc]c").0 == "• a[a\n• bb\n• c]c")
        #expect(toggle(.number, "[a\nb\nc]").0 == "1. [a\n2. b\n3. c]")
        // A selection that ends at a line's start doesn't take that line.
        #expect(toggle(.bullet, "[a\n]b").0 == "• [a\n]b")
        // Blank lines stay blank, and the numbers start over after one.
        #expect(toggle(.number, "[a\n\nb]").0 == "1. [a\n\n1. b]")
    }

    @Test func theSameChoiceAgainRemovesTheMarkers() {
        #expect(toggle(.bullet, "• mi|lk") == ("mi|lk", .ended))
        #expect(toggle(.number, "1. |milk") == ("|milk", .ended))
        #expect(toggle(.bullet, "[• a\n• b]").0 == "[a\nb]")
        #expect(toggle(.bullet, "- |a").0 == "|a")
    }

    @Test func theOtherChoiceSwitchesTheKind() {
        #expect(toggle(.number, "• a|") == ("1. a|", .numbered))
        #expect(toggle(.bullet, "1. a|") == ("• a|", .bulleted))
        #expect(toggle(.number, "[• a\n• b]").0 == "1. [a\n2. b]")
    }

    @Test func numbersGoOnFromTheListAbove() {
        #expect(toggle(.number, "1. a\n2. b\nc|").0 == "1. a\n2. b\n3. c|")
        #expect(toggle(.number, "x\n|y\n2. z").0 == "x\n1. |y\n2. z")
        #expect(toggle(.bullet, "1. a\n2. b|\n3. c").0 == "1. a\n• b|\n1. c")
    }
}

@Suite struct ListSending {
    @Test func bulletsGoOutAsMarkdown() {
        #expect(sentList(box("• a\n  • b\n1. c")) == "- a\n  - b\n1. c")
        #expect(sentList("words • not a marker") == "words • not a marker")
        #expect(sentList("-") == "-")
        #expect(sentList("```\n• kept\n```") == "```\n• kept\n```")
    }

    @Test func emptyItemsAtTheEndAreLeftOut() {
        #expect(sentList(box("• a\n• ")) == "- a")
        #expect(sentList("1. a\n2.\u{2004}\n") == "1. a")
        #expect(sentList(dot) == "")
    }

    @Test func aCommandOrTerminalLineIsNotTouched() {
        #expect(sentList("!echo\n• a") == "!echo\n• a")
    }
}

@Suite("Lists in your own bubble")
struct ListBubbleTests {
    private func item(_ marker: String, _ words: String, typed: String? = nil, indent: String = "", depth: Int = 0) -> BubbleLine {
        .item(marker: marker, words: words, indent: indent, typed: typed ?? marker, depth: depth)
    }

    @Test func aListInTheMiddleOfProse() {
        #expect(bubbleLines("Please:\n- milk\n* eggs\n\nThanks") == [
            .words("Please:"), item("•", "milk", typed: "-"), item("•", "eggs", typed: "*"), .words(""), .words("Thanks"),
        ])
    }

    @Test func numbersStartingAtOneOrContinuing() {
        #expect(bubbleLines("1. one\n2) two\nwhy:\n3. three\n\n1. again") == [
            item("1.", "one"), item("2)", "two"), .words("why:"), item("3.", "three"), .words(""), item("1.", "again"),
        ])
    }

    @Test func aNumberThatStartsNoListStaysAsTyped() {
        #expect(bubbleLines("2026. A good year") == nil)
        #expect(bubbleLines("3. third of nothing") == nil)
        #expect(bubbleLines("12345. no") == nil)
    }

    @Test func whatOnlyLooksLikeAListStaysAsTyped() {
        for text in ["a - b - c", "-", "- ", "1. ", "-5 degrees", "+ added line", "* * *", "- - -", "```\n- not an item\n1. nor this", "no list at all"] {
            #expect(bubbleLines(text) == nil, "\(text)")
        }
    }

    @Test func anIndentedItemSitsDeeper() {
        #expect(bubbleLines("- a\n  - b\n    1. c") == [
            item("•", "a", typed: "-"), item("◦", "b", typed: "-", indent: "  ", depth: 1), item("1.", "c", indent: "    ", depth: 2),
        ])
    }

    @Test func bulletsAlreadyDrawnAndWindowsLineBreaks() {
        #expect(bubbleLines("• a 🍎\r\n• b") == [item("•", "a 🍎"), item("•", "b")])
    }

    @Test func aListYouWroteShowsWholeLongerThanPlainWords() {
        let twelve = (1 ... 12).map { "- item \($0)" }.joined(separator: "\n")
        #expect(!isLongMessage(twelve))
        #expect(isLongMessage((1 ... 30).map { "- item \($0)" }.joined(separator: "\n")))
        #expect(isLongMessage("- " + String(repeating: "x", count: 1500)))
        #expect(isLongMessage((1 ... 12).map { "line \($0)" }.joined(separator: "\n")))
        #expect(!isLongMessage("a short one"))
    }
}

@Suite("The box's own markers")
struct ListOwnMarkers {
    @Test func whatTheRulesWriteIsMarkedAsTheirs() {
        #expect(listTyping(old: "-", new: "- ", caret: 2)?.text == dot)
        #expect(listTyping(old: dot + "a", new: dot + "a\n", caret: 4)?.text == dot + "a\n" + dot)
        #expect(listTyping(old: "1. a", new: "1. a\n", caret: 5)?.text == "1. a\n2.\u{2004}")
        #expect(listToggle(text: "a", from: 1, to: 1, kind: .bullet).text == dot + "a")
        #expect(listToggle(text: "a", from: 1, to: 1, kind: .number).text == "1.\u{2004}a")
    }

    @Test func theyGoOutAsPlainMarkdown() {
        #expect(sentList(dot + "a\n  " + dot + "b\n1.\u{2004}c\n-\u{2004}d") == "- a\n  - b\n1. c\n- d")
    }

    @Test func aPastedBulletListContinuedStaysAsPasted() {
        #expect(listTyping(old: "• a", new: "• a\n", caret: 4)?.text == "• a\n• ")
        #expect(sentList("• a\n• ") == "• a")
    }

    @Test func onlyEmptyItemsTheBoxWroteAreLeftOut() {
        #expect(sentList(dot + "a\n" + dot) == "- a")
        #expect(sentList("1. a\n2.\u{2004}\n") == "1. a")
        #expect(sentList(dot) == "")
        #expect(sentList("@@ -1 +1 @@\n- ") == "@@ -1 +1 @@\n- ")
        #expect(sentList("1. ") == "1. ")
    }

    @Test func backspaceTakesTheBoxsMarkerToo() {
        let edit = listTyping(old: dot, new: "•", caret: 1)
        #expect(edit?.text == "")
        #expect(edit?.announce == .ended)
    }
}

@Suite("Only the list being edited is renumbered")
struct ListRenumberingScope {
    private let skips = "1. open the app\n5. tap Save"

    @Test func typingElsewhereChangesNoNumbers() {
        #expect(typed("x", into: skips + "\nthen|") == skips + "\nthenx|")
        #expect(typed("x", into: "1. a\n1. b\n\nwords|") == "1. a\n1. b\n\nwordsx|")
        // Another list, edited: the first one keeps its numbers.
        #expect(typed("\n", into: "1. a\n5. b\n\n1. c|") == "1. a\n5. b\n\n1. c\n2. |")
    }

    @Test func aListThatSkippedNumbersKeepsThem() {
        #expect(typed("\n", into: skips + "|") == skips + "\n6. |")
        #expect(typed("x", into: "1. open the app|\n5. tap Save") == "1. open the appx|\n5. tap Save")
        #expect(typed("\n", into: "1. a|\n1. b") == "1. a\n2. |\n1. b")
    }

    @Test func changingANumberByHandIsLeftAlone() {
        #expect(typed("5", into: "1. a\n[2]. b\n3. c") == "1. a\n5|. b\n3. c")
    }

    @Test func anIdenticalLineElsewhereIsNotTouched() {
        // "3. c" stands both in the edited list and in a note further down.
        #expect(typed("", into: "1. a\n[2. b\n]3. c\n\nsee\n3. c") == "1. a\n|2. c\n\nsee\n3. c")
    }
}

@Suite("Code is left alone")
struct ListCodeLines {
    private let blocks = [
        "~~~\n- a\n~~~", "````\n```\n- a\n```\n````", "~~~~\n~~~\n- a\n~~~~", "```\n~~~\n- a\n```", "words\n\n    - a\n    * b", "words\n\n\t- a",
    ]

    @Test func noBubbleList() {
        for text in blocks { #expect(bubbleLines(text) == nil, "\(text)") }
    }

    @Test func nothingIsRewrittenOnTheWayOut() {
        for text in ["~~~\n" + dot + "a\n~~~", "````\n```\n" + dot + "a\n```\n````", "words\n\n    " + dot + "a"] {
            #expect(sentList(text) == plain(text), "\(text)")
        }
    }

    @Test func nothingIsTypedIntoAList() {
        for before in ["~~~\n-", "````\n```\n-", "    -", "words\n\t-"] {
            #expect(listTyping(old: before, new: before + " ", caret: before.count + 1) == nil, "\(before)")
        }
    }

    @Test func aClosedFenceEndsAndAListItemsIndentIsNotCode() {
        #expect(typed(" ", into: "~~~\nx\n~~~\n-|") == "~~~\nx\n~~~\n• |")
        #expect(typed("\n", into: "• a\n    • b|") == "• a\n    • b\n    • |")
        #expect(bubbleLines("- a\n\n    - b")?.count == 3)
        #expect(typed(" ", into: "```x``` is inline\n-|") == "```x``` is inline\n• |")
    }
}

@Suite("Lists in your own bubble that start above 1")
struct ListBubbleRuns {
    @Test func aSequentialRunOfTwoOrMoreIsAList() {
        let out = bubbleLines("8. eight\n9. nine\n10. ten")
        #expect(out == ["8.", "9.", "10."].enumerated().map { i, m in .item(marker: m, words: ["eight", "nine", "ten"][i], indent: "", typed: m, depth: 0) })
        #expect(bubbleLines("3. c\n   - sub\n4. d")?.count == 3)
    }

    @Test func oneAloneOrOutOfOrderStaysText() {
        for text in ["3. third of nothing", "2024. was a year", "3. a\n7. b", "5. a\n\n9. b"] { #expect(bubbleLines(text) == nil, "\(text)") }
    }
}

@Suite("What a change to the box becomes")
struct ListBoxChange {
    private func change(_ old: String, _ new: String, ours: Bool = false) -> BoxChange {
        boxChange(old: old, new: new, ours: ours, focused: true, terminal: false, listening: false, dictated: false, composing: false, caret: nil)
    }

    private let twelve = (1 ... 12).map { "\($0). x" }

    @Test func theRulesOwnRewriteIsNeverAPaste() {
        var rows = twelve
        rows.insert("2.\u{2004}", at: 1)
        let returned = (["1. x", ""] + twelve.dropFirst()).joined(separator: "\n")
        let renumbered = (["1. x", "2.\u{2004}"] + (3 ... 13).map { "\($0). x" }).joined(separator: "\n")
        // The rewrite itself looks like a long paste: only knowing it is ours keeps it in the box.
        #expect(pastedPart(returned, renumbered) != nil)
        #expect(change(returned, renumbered, ours: true) == .nothing)
        let words = (1 ... 12).map { "item \($0)" }.joined(separator: "\n")
        let listed = listToggle(text: words, from: 0, to: words.count, kind: .bullet).text
        #expect(change(words, listed, ours: true) == .nothing)
    }

    @Test func aLongPasteIsStillHeldAndAShortOneRuled() {
        let long = twelve.joined(separator: "\n")
        #expect(change("see ", "see " + long) == .held(pasted: long, rest: "see "))
        #expect(change("-", "- ") == .list(ListEdit(text: dot, from: 2, to: 2, announce: .bulleted)))
        #expect(change("a", "ab") == .nothing)
    }

    @Test func aCursorFromBeforeTheChangeIsNotBelieved() {
        let cases = [("1. a\n2. b", "1. a\n7. new\n2. b", 5), ("-", "- ", 1), ("• a", "• a\n", 3), ("1. a\n2. b\n3. c", "1. a\n3. c", 10)]
        for (old, new, stale) in cases {
            #expect(listTyping(old: old, new: new, caret: stale) == listTyping(old: old, new: new, caret: nil), "\(new)")
        }
    }
}

@Suite("The field's cursor, and what goes into it")
struct ListFieldPlaces {
    private func at(_ location: Int, _ length: Int = 0, in text: String) -> [Int]? {
        characterRange(NSRange(location: location, length: length), in: text).map { [$0.from, $0.to] }
    }

    /// The field counts in UTF-16 units; a place kept from a longer text must be refused, never trusted (it crashed the box).
    @Test func aPlaceFromAnotherTextIsNoPlace() {
        let text = "1.\u{2004}a\n2.\u{2004}b"
        #expect(at(text.utf16.count, in: text) == [text.count, text.count])
        #expect(at(text.utf16.count + 1, in: text) == nil)
        #expect(at(2, 40, in: text) == nil)
        #expect(at(NSNotFound, in: text) == nil)
        #expect(at(1, in: "") == nil)
    }

    @Test func emojiAreOneCharacterAndAHalfOfOneDoesNotCrash() {
        #expect(at(2, 3, in: "a 🍎x") == [2, 4])
        #expect((at(3, in: "a 🍎x")?[0] ?? 0) <= 3)
        let family = "👨‍👩‍👧 " + dot + "b"
        #expect(at(family.utf16.count, in: family) == [family.count, family.count])
        for n in 0 ... family.utf16.count { #expect((at(n, in: family)?[0] ?? 0) <= family.count) }
    }

    @Test func andBack() {
        let text = "👍\n" + dot + "a"
        #expect(fieldRange(from: 2, to: 5, in: text) == NSRange(location: 3, length: 3))
        #expect(fieldRange(from: 99, to: 99, in: text) == NSRange(location: text.utf16.count, length: 0))
    }

    /// The one stretch to put into the field so it reads as the rules want, whole characters only.
    @Test func theStretchThatChanged() {
        func check(_ old: String, _ new: String) {
            let change = fieldChange(from: old, to: new)
            #expect((old as NSString).replacingCharacters(in: change.range, with: change.text) == new, "\(old) → \(new)")
            #expect(Range(change.range, in: old) != nil)
        }
        check("- ", dot)
        check("1. a\n2. b", "1. a\n2.\u{2004}\n3. b")
        check("👍 a", "👎 a")
        check("", "x")
        check("abc", "abc")
        #expect(fieldChange(from: "1. a\n2. b", to: "1. a\n\n2. b").range.length == 0)
    }

    @Test func theBoxsSpaceNeverGoesOut() {
        #expect(sentList("/note\n" + dot + "a") == "/note\n• a")
        #expect(sentList("!echo\n1.\u{2004}a") == "!echo\n1. a")
        #expect(sentList("```\n" + dot + "a\n```") == "```\n• a\n```")
    }
}
