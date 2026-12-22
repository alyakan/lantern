import LanternProtocol

// The plan Claude keeps (its to-do list, or Lantern's checklist), as the chat's plan card says it (plan.ts's progressOf).

public struct PlanProgress: Equatable, Sendable {
    public var done: Int
    public var total: Int
    /// What is being done now ("Fixing the bug"), else the first step not done yet; nil once every step is done.
    public var current: String?
    public var finished: Bool
    /// "3 of 5": how many steps are done of all of them. The checklist line, the thread's story header and the Mac all say it so.
    public var count: String

    public init(done: Int, total: Int, current: String?, finished: Bool, count: String) {
        self.done = done
        self.total = total
        self.current = current
        self.finished = finished
        self.count = count
    }

    /// The card shows while there is a plan with something left in it.
    public var shows: Bool { total > 0 && !finished }
}

public func planOf(_ todos: [RemoteTodo]) -> PlanProgress {
    let done = todos.filter { $0.status == "completed" }.count
    let doing = todos.firstIndex { $0.status == "in_progress" }
    let now = doing.map { todos[$0] } ?? todos.first { $0.status != "completed" }
    let current = now.map { $0.status == "in_progress" ? $0.activeForm : $0.content }
    return PlanProgress(done: done, total: todos.count, current: current, finished: !todos.isEmpty && done == todos.count,
                        count: "\(done) of \(todos.count)")
}

public enum PlanStepState: Sendable, Equatable {
    case done, doing, ahead
}

public struct PlanStep: Equatable, Sendable {
    /// The step under way in its doing form ("Fixing the bug"), the others as written.
    public var text: String
    public var state: PlanStepState
    /// For VoiceOver: "Done: Write tests".
    public var label: String
}

public func planSteps(_ todos: [RemoteTodo]) -> [PlanStep] {
    todos.map { t in
        switch t.status {
        case "completed": PlanStep(text: t.content, state: .done, label: "Done: \(t.content)")
        case "in_progress": PlanStep(text: t.activeForm, state: .doing, label: "Doing: \(t.content)")
        default: PlanStep(text: t.content, state: .ahead, label: "To do: \(t.content)")
        }
    }
}
