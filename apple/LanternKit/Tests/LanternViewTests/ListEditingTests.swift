@testable import LanternView
import Testing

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
    return (String(text), from, to)
}

private func marked(_ text: String, _ from: Int, _ to: Int) -> String {
    var chars = Array(text)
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

    @Test func aPastedListShowsAsOne() {
        #expect(typed("- a\n- b", into: "|") == "• a\n• b|")
        #expect(typed("* a\n  * b", into: "|") == "• a\n  • b|")
        #expect(typed("1. a\n1. b\n1. c", into: "|") == "1. a\n2. b\n3. c|")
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
        #expect(sentList("• a\n  • b\n1. c") == "- a\n  - b\n1. c")
        #expect(sentList("words • not a marker") == "words • not a marker")
        #expect(sentList("-") == "-")
        #expect(sentList("```\n• kept\n```") == "```\n• kept\n```")
    }

    @Test func emptyItemsAtTheEndAreLeftOut() {
        #expect(sentList("• a\n• ") == "- a")
        #expect(sentList("1. a\n2. \n") == "1. a")
        #expect(sentList("• ") == "")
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
