import LanternProtocol
import LanternView
import Testing

private func story(steps: [RemoteTodo] = [], tests: [RemoteThreadTests] = [], merge: RemoteThreadMerge? = nil, tidy: Int? = nil) -> RemoteThreadStory {
    RemoteThreadStory(added: 41, base: "main", branch: "lantern/shape-it-live", filesChanged: 3, goal: "Shape your app with your hands",
                      images: [RemoteThreadImage(id: "aa", name: "a.png"), RemoteThreadImage(id: "bb", name: "b.png")], merge: merge,
                      model: "claude-sonnet-5-5", name: "Shape it live", removed: 7, slot: "t1", startedMs: 100 * 60000 - 14 * 60000,
                      steps: steps, tests: tests, tidyBytes: tidy)
}

private func todo(_ status: String, _ text: String) -> RemoteTodo { RemoteTodo(activeForm: "\(text)…", content: text, status: status) }

@Suite("A thread's story")
struct ThreadStoryTests {
    let now = 100 * 60000

    @Test func theHeaderHasTheGoalWhenItStartedTheModelTheBranchAndTheNumbers() {
        let h = storyHeaderOf(story(tests: [RemoteThreadTests(failed: 0, framework: "cargo", passed: 2110), RemoteThreadTests(failed: 2, framework: "vitest", passed: 40)]), now: now)
        #expect(h.goal == "Shape your app with your hands")
        #expect(h.started == "Started 14 min ago")
        #expect(h.model == "Sonnet 5.5")
        #expect(h.branch == "lantern/shape-it-live")
        #expect(h.changes == "3 files · +41 −7")
        #expect(h.tests.map(\.text) == ["cargo 2110 passed", "vitest 40 passed, 2 failed"])
        #expect(h.tests.map(\.failed) == [false, true])
        #expect(h.pictures == ["aa", "bb"])
        #expect(h.stepsLine == nil)
    }

    @Test func theStepsAreDoneCurrentOrPendingAndTheCurrentOneUsesItsPresentTense() {
        let h = storyHeaderOf(story(steps: [todo("completed", "Write the tests"), todo("in_progress", "Build the card"), todo("pending", "Check the sheet")]), now: now)
        #expect(h.steps.map(\.state) == [.done, .current, .pending])
        #expect(h.steps.map(\.text) == ["Write the tests", "Build the card…", "Check the sheet"])
        #expect(h.stepsLine == "1 of 3 steps")
    }

    @Test func withNoStepMarkedTheFirstOpenOneIsCurrent() {
        let h = storyHeaderOf(story(steps: [todo("completed", "a"), todo("pending", "b"), todo("pending", "c")]), now: now)
        #expect(h.steps.map(\.state) == [.done, .current, .pending])
    }

    @Test func modelNamesAreReadableAndUnknownOnesStay() {
        #expect(modelName("claude-opus-5-5") == "Opus 5.5")
        #expect(modelName("claude-fable-5-2") == "Fable 5.2")
        #expect(modelName("gpt-x") == "gpt-x")
    }

    @Test func sizesAreSaidAsAPersonSaysThem() {
        #expect(bytesText(4_200_000_000) == "4.2 GB")
        #expect(bytesText(310_000_000) == "310 MB")
        #expect(bytesText(12_000) == "12 KB")
        #expect(bytesText(900) == "900 bytes")
    }

    @Test func theMergeSheetHasWhatChangedTheTestsTheVerdictAndWhatTidyingFrees() {
        let merge = RemoteThreadMerge(commits: 2, files: (1 ... 8).map { RemoteThreadFile(added: $0, path: "f\($0).swift", removed: 1) }, into: "main", state: "open", summary: "Adds the story header", token: "00aa11bb22cc33dd", uncommitted: 2, verdict: "Reviewed: fine.")
        let sheet = mergeSheetOf(story(tests: [RemoteThreadTests(failed: 1, framework: "cargo", passed: 10)], merge: merge))!
        #expect(sheet.state == .open)
        #expect(sheet.changes == "2 commits · 8 files · +36 −8")
        #expect(sheet.files.count == 6 && sheet.moreFiles == 2)
        // What the thread reported is shown, but it is Lantern's own run that the Merge button asks over (as the Mac's does).
        #expect(sheet.tests.map(\.failed) == [true])
        #expect(sheet.confirm == nil && sheet.ownTests == nil)
        #expect(sheet.token == "00aa11bb22cc33dd")
        #expect(sheet.verdict == "Reviewed: fine.")
        #expect(sheet.loose == "2 files of loose work will be committed with it.")
        #expect(sheet.tidy == nil)
        let merged = RemoteThreadMerge(commits: 1, files: [], into: "main", state: "merged", summary: "x", token: "00", uncommitted: 0)
        #expect(mergeSheetOf(story(merge: merged, tidy: 4_200_000_000))!.tidy == "Removing its worktree, branch and build folders frees about 4.2 GB.")
        #expect(mergeSheetOf(story()) == nil)
    }

    @Test func tidyingUpIsForTheThreadTheSheetShowedAndNoOther() {
        func merged(_ thread: String?, _ branch: String? = "lantern/gateway", _ state: String = "merged") -> RemoteThreadStory {
            var s = story(merge: RemoteThreadMerge(commits: 1, files: [], into: "main", state: state, summary: "x", token: "00", uncommitted: 0))
            s.thread = thread
            s.branch = branch
            return s
        }
        #expect(tidiesSameThread(merged("a"), merged("a")))
        // Its short id is another thread's now, on another branch or on one that took the same name.
        #expect(!tidiesSameThread(merged("a"), merged("b", "lantern/timestamps")))
        #expect(!tidiesSameThread(merged("a"), merged("b")))
        // Its branch is gone, or it has work proposed again.
        #expect(!tidiesSameThread(merged("a"), merged("a", nil)))
        #expect(!tidiesSameThread(merged("a"), merged("a", "lantern/gateway", "open")))
        // An older Mac names no thread: the branch tells them apart.
        #expect(tidiesSameThread(merged(nil), merged(nil)))
        #expect(!tidiesSameThread(merged(nil), merged(nil, "lantern/timestamps")))
    }

    private func sheet(_ tests: RemoteMergeTests?) -> MergeSheet {
        mergeSheetOf(story(merge: RemoteThreadMerge(commits: 1, files: [], into: "main", state: "open", summary: "x", tests: tests, token: "t1", uncommitted: 0)))!
    }

    @Test func mergingAsksOverTestsRunningOrFailedOnThisBranchAndNotOverTheOthers() {
        #expect(sheet(RemoteMergeTests(confirm: "running", running: true, stale: false)).confirm == .running)
        #expect(sheet(RemoteMergeTests(confirm: "failed", failed: 2, last: "failed", passed: 310, running: false, stale: false)).confirm == .failed)
        // Never ran, passed, or out of date: the Mac's button merges with no question, and so does the phone's.
        #expect(sheet(RemoteMergeTests(running: false, stale: false)).confirm == nil)
        #expect(sheet(RemoteMergeTests(last: "passed", passed: 12, running: false, stale: false)).confirm == nil)
        #expect(sheet(RemoteMergeTests(failed: 1, last: "failed", running: false, stale: true)).confirm == nil)
        #expect(sheet(nil).confirm == nil)
        #expect(MergeConfirm.running.title == "Tests are still running. Merge anyway?")
        #expect(MergeConfirm.failed.title == "Tests failed. Merge anyway?")
    }

    @Test func lanternsOwnRunIsToldInAWordOrTwo() {
        #expect(sheet(RemoteMergeTests(running: true, stale: false)).ownTests.map { [$0.text, "\($0.failed)"] } == ["Lantern's tests are running…", "false"])
        #expect(sheet(RemoteMergeTests(last: "passed", passed: 12, running: false, stale: false)).ownTests.map { [$0.text, "\($0.failed)"] } == ["Lantern's run: 12 passed", "false"])
        #expect(sheet(RemoteMergeTests(failed: 2, last: "failed", running: false, stale: false)).ownTests.map { [$0.text, "\($0.failed)"] } == ["Lantern's run: 2 failed", "true"])
        #expect(sheet(RemoteMergeTests(last: "timed_out", running: false, stale: false)).ownTests.map { [$0.text, "\($0.failed)"] } == ["Lantern's run timed out", "true"])
        #expect(sheet(RemoteMergeTests(failed: 2, last: "failed", running: false, stale: true)).ownTests.map { [$0.text, "\($0.failed)"] } == ["Lantern's run: 2 failed (out of date: the branch changed since)", "false"])
        #expect(sheet(RemoteMergeTests(running: false, stale: false)).ownTests == nil)
    }
}

@Suite("What a story says before there is anything to say")
struct StoryQuietTests {
    @Test func aTestRunThatCountedNothingIsNotAChip() {
        let h = storyHeaderOf(story(tests: [RemoteThreadTests(failed: 0, framework: "swift", passed: 0), RemoteThreadTests(failed: 0, framework: "cargo", passed: 5)]), now: 0)
        #expect(h.tests.map(\.text) == ["cargo 5 passed"])
    }

    @Test func theStepsLineIsTheChecklistLinesCount() {
        let todos = [todo("completed", "a"), todo("in_progress", "b"), todo("pending", "c")]
        #expect(storyHeaderOf(story(steps: todos), now: 0).stepsLine == "\(planOf(todos).count) steps")
    }
}
