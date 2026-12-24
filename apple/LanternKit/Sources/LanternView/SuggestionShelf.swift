/// The rows of the suggested threads as they are drawn, which is not always the Mac's list: the list drops a suggestion before
/// the Mac has replied to Start, and at once when it is answered on the Mac, and a row has to be there to say what became of it.
/// A row rests, is pressed (the Mac is asked), then started (it said yes: the tick) before it goes. Rows keep the order they
/// were first drawn in, so a refused one comes back where it was. The Mac's src/lib/suggestionShelf.ts, in Swift.
public struct SuggestionShelf: Equatable, Sendable {
    public enum Choice: Sendable { case start, dismiss }
    public enum Phase: Sendable { case resting, pressed, started }

    public struct Row: Identifiable, Equatable, Sendable {
        public var suggestion: SuggestedThread
        public var phase: Phase = .resting
        public var choice: Choice?
        /// Its whole name and reason are shown (a tap on a cut one).
        public var open = false
        public var id: String { suggestion.id }
    }

    public private(set) var rows: [Row] {
        didSet {
            if let refusedID, !rows.contains(where: { $0.id == refusedID }) { (problem, self.refusedID) = (nil, nil) }
        }
    }
    /// What the Mac said to the last Start or Dismiss it refused. It goes with that row, or at the next press.
    public private(set) var problem: String?
    private var refusedID: String?
    /// The ids of the Mac's list as it last was.
    private var onList: Set<String>
    /// Answered here: not drawn again while the list still carries them.
    private var gone: Set<String> = []

    public init(_ list: [SuggestedThread] = []) {
        rows = list.map { Row(suggestion: $0) }
        onList = Set(list.map(\.id))
    }

    /// Opens a row, or closes it.
    public mutating func toggle(_ id: String) {
        guard let i = rows.firstIndex(where: { $0.id == id }) else { return }
        rows[i].open.toggle()
    }

    /// The Mac's list changed.
    public mutating func listed(_ list: [SuggestedThread]) {
        let now = Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        // An id the list has dropped is forgotten: the Mac numbers from 1 again when it restarts.
        onList = Set(now.keys)
        gone.formIntersection(onList)
        rows = rows.compactMap { row in
            var row = row
            if let s = now[row.id] {
                if !gone.contains(row.id) { row.suggestion = s }
                return row
            }
            // Pressed or started here, it stays until the reply and its tick; dropped by anyone else, it goes.
            return row.phase == .resting ? nil : row
        }
        let drawn = Set(rows.map(\.id))
        rows += list.filter { !drawn.contains($0.id) && !gone.contains($0.id) }.map { Row(suggestion: $0) }
    }

    /// Takes a press, one at a time: false when another is still waiting for the Mac, or this row isn't resting.
    public mutating func press(_ id: String, _ choice: Choice) -> Bool {
        guard !rows.contains(where: { $0.phase == .pressed }), let i = index(id, .resting) else { return false }
        rows[i].phase = .pressed
        rows[i].choice = choice
        (problem, refusedID) = (nil, nil)
        return true
    }

    /// The Mac said yes: a start shows its tick, a dismissal just goes.
    public mutating func answered(_ id: String) {
        guard let i = index(id, .pressed) else { return }
        // Only while the list still has it: one it has already dropped may come back as another suggestion's id.
        if onList.contains(id) { gone.insert(id) }
        if rows[i].choice == .start { rows[i].phase = .started } else { rows.remove(at: i) }
    }

    /// The Mac said no: the row is as it was.
    public mutating func refused(_ id: String, _ why: String? = nil) {
        guard let i = index(id, .pressed) else { return }
        (problem, refusedID) = (why, id)
        rows[i].phase = .resting
        rows[i].choice = nil
    }

    /// A refused row the list still hasn't got back after a while is really gone.
    public mutating func lapse(_ id: String, _ list: [SuggestedThread]) {
        guard !list.contains(where: { $0.id == id }), let i = index(id, .resting) else { return }
        rows.remove(at: i)
    }

    /// The tick has been seen.
    public mutating func finish(_ id: String) {
        rows.removeAll { $0.id == id && $0.phase == .started }
    }

    private func index(_ id: String, _ phase: Phase) -> Int? {
        rows.firstIndex { $0.id == id && $0.phase == phase }
    }
}
