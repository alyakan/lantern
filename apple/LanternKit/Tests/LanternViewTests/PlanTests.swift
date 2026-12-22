import LanternProtocol
import Testing
@testable import LanternView

// plan.test.ts's progressOf, ported, and the card's "3 of 5".

private func todo(_ content: String, _ status: String, _ active: String? = nil) -> RemoteTodo {
    RemoteTodo(activeForm: active ?? "\(content)…", content: content, status: status)
}

@Suite("The plan Claude keeps")
struct PlanTests {
    @Test func countsWhatIsDoneAndSaysWhatIsBeingDoneNow() {
        let p = planOf([todo("A", "completed"), todo("B", "in_progress", "Doing B"), todo("C", "pending")])
        #expect(p == PlanProgress(done: 1, total: 3, current: "Doing B", finished: false, count: "1 of 3"))
        // The thread story header says the very same.
    }

    @Test func namesTheFirstNotDoneWhenNothingIsInProgress() {
        let p = planOf([todo("A", "completed"), todo("B", "pending")])
        #expect(p.current == "B")
        #expect(p.count == "1 of 2")
    }

    @Test func isFinishedWhenAllAreDoneAndNotWhenEmpty() {
        #expect(planOf([todo("A", "completed")]) == PlanProgress(done: 1, total: 1, current: nil, finished: true, count: "1 of 1"))
        #expect(planOf([]) == PlanProgress(done: 0, total: 0, current: nil, finished: false, count: "0 of 0"))
    }

    /// The card shows only while there is a plan with something left in it.
    @Test func showsOnlyWhileStepsAreLeft() {
        #expect(!planOf([]).shows)
        #expect(!planOf([todo("A", "completed")]).shows)
        #expect(planOf([todo("A", "pending")]).shows)
    }

    @Test func eachStepSaysItselfAsItStands() {
        let steps = planSteps([todo("A", "completed"), todo("B", "in_progress", "Doing B"), todo("C", "pending"), todo("D", "odd")])
        #expect(steps.map(\.text) == ["A", "Doing B", "C", "D"])
        #expect(steps.map(\.state) == [.done, .doing, .ahead, .ahead])
        #expect(steps.map(\.label) == ["Done: A", "Doing: B", "To do: C", "To do: D"])
    }
}
