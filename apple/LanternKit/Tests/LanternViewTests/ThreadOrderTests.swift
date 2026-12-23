import LanternProtocol
import LanternSync
import LanternView
import Testing

private func chat(_ slot: String, title: String? = "A thread", status: ChatStatus = .working, lead: String? = "main", preview: String? = nil,
                  activeAt: Int = 1000, progress: RemoteThreadProgress? = nil, resolved: Bool? = nil) -> RemoteChat {
    RemoteChat(activeAt: activeAt, coordinator: lead == nil ? true : nil, lastSeq: 1, lead: lead, preview: preview, progress: progress, project: "lantern",
               resolved: resolved, slot: slot, status: status, title: title)
}

@Suite("The Threads sheet keeps its order and says what a thread does in words")
struct ThreadOrderTests {
    let now = 100 * 60000

    private func slots(_ t: ChatThreads?) -> [[String]] { t!.groups.map { $0.rows.map(\.slot) } }

    @Test func rowsStayOldestFirstWhateverTheThreadsDo() {
        // w10 started after w2: by the number, not the letters. The newest activity is on w10 and the oldest on w1.
        var list = [chat("main", lead: nil), chat("w10", activeAt: 9000), chat("w2", activeAt: 5000), chat("w1", activeAt: 100)]
        #expect(slots(threadsOf(list, lead: "main", now: now)) == [["w1", "w2", "w10"]])
        // w1 speaks last: nothing moves.
        list = [chat("main", lead: nil), chat("w10", activeAt: 9000), chat("w2", activeAt: 5000), chat("w1", activeAt: 99999)]
        #expect(slots(threadsOf(list, lead: "main", now: now)) == [["w1", "w2", "w10"]])
        // Nor does the order the Mac listed them in.
        list = [chat("w2"), chat("w1"), chat("main", lead: nil), chat("w10")]
        #expect(slots(threadsOf(list, lead: "main", now: now)) == [["w1", "w2", "w10"]])
    }

    @Test func aRowMovesOnlyWhenItsGroupChangesAndLandsOldestFirstInTheNewOne() {
        let before = [chat("main", lead: nil), chat("w1"), chat("w2"), chat("w3", status: .needsYou), chat("w4")]
        let t = threadsOf(before, lead: "main", now: now)!
        #expect(t.groups.map(\.title) == ["Waiting on you", "Working"])
        #expect(slots(t) == [["w3"], ["w1", "w2", "w4"]])
        // w2 asks a question: it leaves Working for Waiting on you, after the older w3, and the others stay as they were.
        let after = [chat("main", lead: nil), chat("w1"), chat("w2", status: .needsYou), chat("w3", status: .needsYou), chat("w4")]
        #expect(slots(threadsOf(after, lead: "main", now: now)) == [["w2", "w3"], ["w1", "w4"]])
    }

    @Test func resolvedAndOtherChatsKeepTheirOrderToo() {
        let list = [chat("main", lead: nil), chat("w3", status: .idle, resolved: true), chat("w1", status: .idle, resolved: true), chat("w2", status: .idle, preview: "x", resolved: true)]
        #expect(threadsOf(list, lead: "main", now: now)!.resolved.map(\.slot) == ["w1", "w2", "w3"])
        let others = [chat("main", lead: nil), chat("c9", status: .idle, lead: nil), chat("c3", status: .idle, lead: nil), chat("c5", status: .idle, lead: nil)]
        #expect(otherChatsOf(others.map { var c = $0; c.coordinator = c.slot == "main" ? true : nil; return c }, coordinator: "main", now: now).map(\.slot) == ["c3", "c5", "c9"])
    }

    @Test func aToolsStepIsSaidAsAVerbNeverAsItsCommand() {
        let steps: [(String, String)] = [
            ("Bash cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings", "Running a command"),
            ("Bash PATH=\"/Users/alyyakan/.nvm/versions/node/v24.13.0/bin:$PATH\" npx vitest run", "Running a command"),
            ("Bash bash /private/tmp/claude-501/-Users-alyyakan-Library/shot.sh 90FDAB2A chat x", "Running a command"),
            ("Bash xcodebuild -project apple/Lantern.xcodeproj -scheme Lantern build", "Running a command"),
            ("Read /Users/alyyakan/dev/lantern/src/store.ts", "Reading files"),
            ("Edit apple/Lantern/Chat/ThreadsSheet.swift", "Editing code"),
            ("Grep isPlainLine", "Searching the code"),
            ("mcp__lantern__checklist_set {\"todos\":[]}", "Using a tool"),
        ]
        for (raw, plain) in steps {
            #expect(plainStatus(chat("w1", preview: raw)) == plain, "\(raw)")
        }
    }

    @Test func aChecklistStepOrWhatItSaidIsTheLineWhenItReadsAsWords() {
        let step = RemoteThreadProgress(done: 2, parked: nil, step: "Recording the iPhone demo", total: 5, waitingOn: nil)
        #expect(plainStatus(chat("w1", preview: "Bash xcrun simctl io booted recordVideo --codec=h264 a.mov", progress: step)) == "Recording the iPhone demo")
        #expect(plainStatus(chat("w1", preview: "Built the form and ran its tests.")) == "Built the form and ran its tests.")
        #expect(plainStatus(chat("w1", preview: "Thinking")) == "Thinking")
        #expect(plainStatus(chat("w1", preview: nil)) == nil)
        #expect(plainStatus(chat("w1", preview: "  ")) == nil)
        let parked = RemoteThreadProgress(done: 1, parked: true, step: "Waiting for the build", total: 3, waitingOn: "the release build")
        #expect(plainStatus(chat("w1", status: .idle, progress: parked)) == "Waiting on the release build")
        let parkedOnACommand = RemoteThreadProgress(done: 1, parked: true, step: nil, total: 3, waitingOn: "cargo test --manifest-path src-tauri/Cargo.toml")
        #expect(plainStatus(chat("w1", status: .idle, progress: parkedOnACommand)) == "Waiting on a background job")
    }

    @Test func aLineThatLooksLikeACommandIsNeverShown() {
        let commands = [
            "cd /Users/alyyakan/dev/lantern && cargo test", "/private/tmp/claude-501/run.sh now", "~/bin/disk-sweep --dry-run", "ls | wc -l",
            "FOO=bar npm test", "npm test -- --runInBand mobile/src/net", "open src-tauri/Cargo.toml", "git log -n 5",
        ]
        for raw in commands {
            #expect(plainStatus(chat("w1", preview: raw)) == nil, "\(raw)")
        }
        // Words that merely contain a slash are words.
        #expect(plainStatus(chat("w1", preview: "Deciding yes/no on the retry")) == "Deciding yes/no on the retry")
    }

    @Test func theRowsSubtitleSourceIsThePlainLine() {
        let list = [chat("main", lead: nil), chat("w1", preview: "Bash cargo clippy --all-targets"), chat("w2", preview: "Running the tests")]
        let rows = threadsOf(list, lead: "main", now: now)!.groups.flatMap(\.rows)
        #expect(rows.map(\.line) == ["Running a command", "Running the tests"])
    }
}
