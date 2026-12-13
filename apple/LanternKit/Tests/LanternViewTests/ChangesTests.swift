import LanternProtocol
import LanternSync
import LanternView
import Testing

private func step(_ id: String, _ edits: [FileEdit]) -> Item {
    var s = StepItem(id: id, name: "Edit", summary: "")
    s.edits = edits
    return .step(s)
}

@Suite("What a chat changed")
struct ChangesTests {
    @Test func oneRowPerFileTheLastEditedFirst() {
        let items = [
            step("s1", [FileEdit(path: "/r/mobile/src/net/link.ts", created: true, added: 10, removed: 0)]),
            step("s2", [FileEdit(path: "/r/README.md", created: false, added: 1, removed: 1)]),
            step("s3", [FileEdit(path: "/r/mobile/src/net/link.ts", created: false, added: 4, removed: 2)]),
        ]
        let files = changedFiles(items)
        #expect(files.map(\.path) == ["/r/mobile/src/net/link.ts", "/r/README.md"])
        #expect(files[0].added == 14)
        #expect(files[0].removed == 2)
        #expect(files[0].created)
        #expect(files[0].name == "link.ts")
        #expect(files[0].folder == "mobile/src/net")
        #expect(files[1].folder == "r")
    }

    @Test func saysHowMuchInALine() {
        #expect(changesLine([]) == nil)
        let one = ChangedFile(path: "/a.ts", added: 3, removed: 1)
        #expect(changesLine([one]) == "1 file · +3 −1")
        #expect(changesLine([one, ChangedFile(path: "/b.ts", added: 2, removed: 0)]) == "2 files · +5 −1")
    }

    @Test func aLinkFindsItsFileWholeOrFromTheProject() {
        let files = [ChangedFile(path: "/Users/a/lantern/mobile/src/net/link.ts", added: 1, removed: 0)]
        #expect(changedFileOf(files, "mobile/src/net/link.ts") == files[0].path)
        #expect(changedFileOf(files, "./mobile/src/net/link.ts") == files[0].path)
        #expect(changedFileOf(files, "/Users/a/lantern/mobile/src/net/link.ts") == files[0].path)
        #expect(changedFileOf(files, "net/link.tsx") == nil)
        #expect(changedFileOf(files, "ink.ts") == nil)
    }

    @Test func theMacsListInTheChatsOwnOrderWhatItAddsAfter() {
        let mac = [ChangedFile(path: "/a", added: 1, removed: 0), ChangedFile(path: "/b", added: 1, removed: 0), ChangedFile(path: "/script-made", added: 1, removed: 0)]
        let edits = [ChangedFile(path: "/b", added: 1, removed: 0), ChangedFile(path: "/a", added: 1, removed: 0)]
        #expect(inEditOrder(mac, edits).map(\.path) == ["/b", "/a", "/script-made"])
    }

    @Test func aLinkedFileNotOnTheListGoesFirstWithNoCounts() {
        let files = [ChangedFile(path: "/r/a.ts", added: 1, removed: 0)]
        #expect(withLinked(files, "a.ts").map(\.path) == ["/r/a.ts"])
        let shown = withLinked(files, "/r/b.ts")
        #expect(shown.map(\.path) == ["/r/b.ts", "/r/a.ts"])
        #expect(shown[0].linked)
        #expect(withLinked(files, nil) == files)
    }

    @Test func fromTheMacKeepsWhatWasDeleted() {
        let rows = fromMac([RemoteChangedFile(added: 0, created: false, deleted: true, path: "/r/old.ts", removed: 12)])
        #expect(rows[0].deleted)
        #expect(rows[0].removed == 12)
        #expect(rows[0].name == "old.ts")
    }

    @Test func eachViewIsNamedAndSaysWhenItIsEmpty() {
        #expect(changeScopes.map(\.label) == ["This chat", "Uncommitted", "This branch"])
        #expect(emptyScopeWords(.chat) == "Nothing changed in this chat yet.")
        #expect(emptyScopeWords(.uncommitted) == "Nothing uncommitted.")
        #expect(emptyScopeWords(.branch) == "This branch has no changes of its own yet.")
    }
}

@Suite("Code from a file, quoted in a message")
struct CodeQuoteTests {
    @Test func aFenceNamesTheFileAndItsLines() {
        #expect(fenced("let a = 1\n", lang: "swift", from: CodeFrom(path: "Sources/A.swift", start: 3, end: 3)) == "```swift Sources/A.swift:3-3\nlet a = 1\n```")
        #expect(fenced("x", lang: "", from: CodeFrom(path: "notes", start: 1, end: 2)) == "```text notes:1-2\nx\n```")
        #expect(fenced("plain", lang: "", from: nil) == "```\nplain\n```")
    }

    @Test func theFenceIsLongerThanAnyRunOfBackticksInside() {
        #expect(fenced("a ``` b", lang: "md", from: nil) == "````md\na ``` b\n````")
    }

    @Test func theLanguageComesFromTheExtension() {
        #expect(langOfPath("a/B.swift") == "swift")
        #expect(langOfPath("x.RS") == "rust")
        #expect(langOfPath("Makefile") == "")
    }

    @Test func linesAreTakenByNumber() {
        let text = "one\ntwo\nthree\nfour"
        #expect(linesOf(text, 2, 3) == "two\nthree")
        #expect(linesOf(text, 3, 2) == "two\nthree")
        #expect(linesOf(text, 4, 9) == "four")
    }
}
