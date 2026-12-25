import Foundation
import LanternLink
import LanternProtocol
import LanternStore
import LanternSync

/// A session that records what it was asked and answers from a table, by op ("send", "new_chat"…).
final class FakeSession: MacSession {
    let welcome: Welcome
    var asked: [Request] = []
    /// How long each request said it would wait for its answer (nil: the usual).
    var waits: [Duration?] = []
    var answers: [String: JSONValue]
    var fail: [String: any Error]
    /// Fails the next ask of an op once, then answers as usual.
    var failOnce: [String: any Error] = [:]
    /// Answers a request itself, when it needs more than its op to (nil: as below).
    var reply: ((Request) throws -> JSONValue?)?
    /// Ops whose answers wait until let go, one by one, in the order they were asked.
    var gated: Set<String> = []
    /// Ops answered with nothing, as a real Mac answers a request that only has to be done.
    var silent: Set<String> = []
    private var gates: [CheckedContinuation<Void, Never>] = []
    /// Answers `new_chat` itself when set (to hold it, or refuse it later).
    var newChat: (() async throws -> JSONValue?)?

    init(epoch: Int, answers: [String: JSONValue] = [:], fail: [String: String] = [:], features: [String] = []) {
        welcome = Welcome(appVersion: "t", epoch: epoch, features: features, macName: "Mac", protocol: 1)
        self.answers = answers
        self.fail = fail.mapValues { LinkError.mac($0) }
    }

    func ask(_ request: Request, within wait: Duration?) async throws -> JSONValue? {
        asked.append(request)
        waits.append(wait)
        let op = request.op
        if op == "new_chat", let newChat { return try await newChat() }
        if gated.contains(op) { await withCheckedContinuation { gates.append($0) } }
        if let error = failOnce.removeValue(forKey: op) { throw error }
        if let error = fail[op] { throw error }
        if let answer = try reply?(request) { return answer }
        return silent.contains(op) ? nil : answers[op] ?? .null
    }

    func letGo() {
        if !gates.isEmpty { gates.removeFirst().resume() }
    }

    func ops(_ op: String) -> [Request] {
        asked.filter { $0.op == op }
    }

    var sentTexts: [String] {
        asked.compactMap { if case let .send(s) = $0 { s.text } else { nil } }
    }
}

extension Request {
    /// The request's "op", as it goes over the wire.
    var op: String {
        guard let data = try? JSONEncoder().encode(self), case let .object(o) = try? JSONDecoder().decode(JSONValue.self, from: data),
              case let .string(op) = o["op"] else { return "" }
        return op
    }
}

/// Lets everything that can run, run (the tasks Sync starts, and the ones they start).
func settle() async {
    for _ in 0 ..< 60 { await Task.yield() }
}

/// A Sync whose frames run when the test says, with a fixed clock and id.
@MainActor
final class Rig {
    var frames: [() -> Void] = []
    var sync: Sync!

    init(now: Int = 100, id: String = "m-1", outbox: (any OutboxStore)? = nil, pictures: (any PhotoStore)? = nil, retryAfter: Duration = Sync.retryAfter,
         markStands: Duration = Sync.markStands) {
        sync = Sync(schedule: { [weak self] fn in self?.frames.append(fn) }, now: { now }, newId: { id }, outbox: outbox ?? NoOutbox(),
                    pictures: pictures ?? NoPhotos(), retryAfter: retryAfter, markStands: markStands)
    }

    func frame() {
        let run = frames
        frames = []
        run.forEach { $0() }
    }

    var state: SyncState { sync.state }

    func items(_ slot: String = "a") -> [Item] {
        sync.state.views[slot]?.items ?? []
    }
}

func delta(_ seq: Int, _ text: String, slot: String = "a") -> ServerMessage {
    .event(.init(event: .textDelta(.init(blockId: "b", text: text)), seq: seq, slot: slot))
}

func chat(_ slot: String, project: String? = nil, status: ChatStatus = .idle, lastSeq: Int = 1, session: String? = nil) -> RemoteChat {
    RemoteChat(activeAt: 1, lastSeq: lastSeq, project: project, session: session, slot: slot, status: status)
}

func photo(_ n: Int) -> PickedImage {
    PickedImage(id: "i\(n)", uri: "file:///p\(n).jpg", data: "DATA\(n)", mediaType: "image/jpeg", width: 10, height: 10)
}

func user(_ item: Item?) -> UserItem? {
    if case let .user(u) = item { u } else { nil }
}

func prompt(_ item: Item?) -> PromptItem? {
    if case let .prompt(p) = item { p } else { nil }
}

func object(_ fields: [String: JSONValue]) -> JSONValue {
    .object(fields)
}

/// A JSON value from a literal, as the Mac would send it.
nonisolated func json(_ text: String) -> JSONValue {
    try! JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
}

/// An outbox kept in memory; `slow` holds its load until let go.
final class MemoryOutbox: OutboxStore {
    var kept: Kept
    var slow = false
    private var waiting: CheckedContinuation<Void, Never>?

    init(_ held: [Held] = [], epoch: Int? = nil) {
        kept = Kept(held: held, epoch: epoch)
    }

    /// Reads that fail as on a phone not yet unlocked since it started.
    var lockedLoads = 0
    var loads = 0

    func load() async throws -> Kept {
        loads += 1
        if slow { await withCheckedContinuation { waiting = $0 } }
        if lockedLoads > 0 {
            lockedLoads -= 1
            throw OutboxLocked()
        }
        return kept
    }

    /// Writing fails (the phone is full, or locked).
    var failing = false

    /// Writing takes until `finishSave()` (a write still going when something else happens).
    var slowSave = false
    private var saving: CheckedContinuation<Void, Never>?

    func save(_ k: Kept) async -> Bool {
        if slowSave { await withCheckedContinuation { saving = $0 } }
        guard !failing else { return false }
        kept = k
        return true
    }

    func finishSave() {
        slowSave = false
        saving?.resume()
        saving = nil
    }

    func forget() {
        kept = Kept()
    }

    func read() {
        slow = false
        waiting?.resume()
        waiting = nil
    }
}

struct Lost: Error {}
