import Foundation
import LanternLink
import LanternProtocol
import LanternSync
import LanternView
import Observation

/// What Sync asks the Mac through: an open Session, or a test's fake.
public protocol MacSession: AnyObject {
    var welcome: Welcome { get }
    /// The Mac's answer, or its error (in words for the user). `within` nil: the usual wait.
    func ask(_ request: Request, within: Duration?) async throws -> JSONValue?
}

extension Session: MacSession {
    public func ask(_ request: Request, within wait: Duration?) async throws -> JSONValue? {
        try await ask(request, within: wait ?? Session.answerWait)
    }
}

/// What a Continue that didn't go says under it, in plain words: what the phone itself says, or the Mac's own answer, never
/// a socket's or a decoder's text.
public func continueProblem(_ error: any Error) -> String {
    macProblem(error, notConnected: "Your Mac isn't connected right now. Continue once it is.", fallback: "Couldn't continue this chat. Try again.")
}

/// Why an artifact didn't open, in the same plain words.
public func artifactProblem(_ error: any Error) -> String {
    macProblem(error, notConnected: "Your Mac isn't connected right now.", fallback: "Couldn't open it. Try again.")
}

/// Why a thread wasn't marked done or open again, in the same plain words.
public func resolveProblem(_ error: any Error) -> String {
    macProblem(error, notConnected: "Your Mac isn't connected right now.", fallback: "That didn't go through. Try again.")
}

private func macProblem(_ error: any Error, notConnected: String, fallback: String) -> String {
    switch error {
    case let e as SyncError:
        return e.message
    case let e as LinkError:
        switch e {
        case .noReply: return "Your Mac didn't answer in time. Try again."
        case .linkLost, .unreachable, .noAnswer: return notConnected
        case .protocolMismatch: return e.errorDescription ?? fallback
        case let .mac(said): return said.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? fallback : said
        case .refused, .failed: return fallback
        }
    case is TransportError:
        return notConnected
    default:
        return fallback
    }
}

/// Why the phone didn't do something, in words for the user (not the Mac's or the link's).
public struct SyncError: Error, LocalizedError, Equatable {
    public let message: String
    public init(_ message: String) {
        self.message = message
    }

    public var errorDescription: String? { message }
}

/// A photo picked for a message: where the phone has it (`uri`, for its thumbnail), and the JPEG as base64 (`data`).
nonisolated public struct PickedImage: Equatable, Sendable {
    public var id: String
    public var uri: String
    public var data: String
    public var mediaType: String
    public var width: Int
    public var height: Int

    public init(id: String, uri: String, data: String, mediaType: String, width: Int, height: Int) {
        self.id = id
        self.uri = uri
        self.data = data
        self.mediaType = mediaType
        self.width = width
        self.height = height
    }

    var remote: RemoteImage { RemoteImage(data: data, mediaType: mediaType) }
}

/// What a new chat may be started on (see Sync.startChat).
public struct NewChatChoice: Equatable, Sendable, Codable {
    public var permissions: RemotePermissions?
    public var preset: String?
    public var workflow: RemoteWorkflow?
    public var provider: String?
    public var model: String?
    public var effort: String?
    public var account: String?

    public init(permissions: RemotePermissions? = nil, preset: String? = nil, workflow: RemoteWorkflow? = nil, provider: String? = nil, model: String? = nil, effort: String? = nil, account: String? = nil) {
        self.permissions = permissions
        self.preset = preset
        self.workflow = workflow
        self.provider = provider
        self.model = model
        self.effort = effort
        self.account = account
    }
}

/// The words for an error the user sees.
func words(_ error: any Error) -> String {
    (error as? LocalizedError)?.errorDescription ?? "\(error)"
}

/// The link went, or the Mac didn't answer in time: not an answer the Mac gave.
func lostWithLink(_ error: any Error) -> Bool {
    switch error as? LinkError {
    case .linkLost, .noReply: true
    default: false
    }
}

/// Opens once; anyone waiting goes on then, or after their own time is up.
final class Gate {
    private(set) var isOpen: Bool
    private var waiters: [Int: CheckedContinuation<Void, Never>] = [:]
    private var next = 0

    init(open: Bool = false) {
        isOpen = open
    }

    func open() {
        guard !isOpen else { return }
        isOpen = true
        let all = waiters
        waiters = [:]
        for (_, w) in all { w.resume() }
    }

    func wait(within: Duration) async {
        if isOpen { return }
        next += 1
        let key = next
        await withCheckedContinuation { c in
            waiters[key] = c
            Task {
                try? await Task.sleep(for: within)
                self.waiters.removeValue(forKey: key)?.resume()
            }
        }
    }
}

/// A start as Sync keeps it while it goes (see Sync.startChat).
final class KeptStart {
    let id: String
    let project: String
    let projectName: String
    let at: Int
    let text: String
    let choice: NewChatChoice
    let images: [PickedImage]
    /// The first message's id, the same however often it is sent, so the Mac takes it once.
    let clientId: String
    var slot: String?
    var queued: [String] = []
    /// Being asked of the Mac now.
    var going = false
    /// Its ask was lost with the link (not refused by the Mac): asked again, by the same id, once the next connection is up.
    var linkLost = false
    /// It was asked of the Mac, and of which run (kept, so the app closing meanwhile doesn't ask another run, which might make a second chat).
    var asked = false
    var askedOf: Int?
    /// How many photos it had when it was kept (they aren't kept past the app).
    var imageCount: Int

    init(id: String, project: String, projectName: String, at: Int, text: String, choice: NewChatChoice, images: [PickedImage], clientId: String) {
        self.id = id
        self.project = project
        self.projectName = projectName
        self.at = at
        imageCount = images.count
        self.text = text
        self.choice = choice
        self.images = images
        self.clientId = clientId
    }
}

/// How a message's ask went: it went; it waits for the Mac (the link went with it: it goes again, by the same id, once the Mac is
/// back); or the Mac refused it (it says why, with Try again).
enum Delivery {
    case went, waits, refused
}

/// The phone's sync: what the Mac pushes goes through the reducer in batches (once a frame, so streamed text doesn't redraw
/// on every piece), the chats the user follows are subscribed again from where they were whenever a connection comes up, and
/// the user's sends and answers go to the Mac. SwiftUI reads `state`.
@Observable
public final class Sync {
    /// How long the Mac has to make a new chat: its window opens it (a few seconds), and a slow Mac or a busy window takes longer.
    public static let newChatWait: Duration = .seconds(60)
    /// How long a Knobs card waits for a replay: the app records it (perhaps after one already being recorded), and it is a few
    /// hundred kilobytes over what may be a mobile connection.
    public static let replayWait: Duration = .seconds(45)
    /// How long a chat's first message may take: the Mac holds it until the chat's agent is up, which it gives a minute and a half.
    public static let firstSendWait: Duration = .seconds(120)
    /// How long the Mac has for what a small model on it works out (where a step goes, a web card's run).
    public static let slowWait: Duration = .seconds(170)
    /// How long the phone keeps what Claude suggested before it asks the Mac again.
    public static let suggestionsKeptMs = 10 * 60 * 1000
    /// How many closed chats keep their messages on the phone.
    public static let keepClosed = 4
    /// What a message that waited says when its photos weren't kept (the app closed meanwhile): it doesn't go without them.
    public static let photosLost = "The app closed before this went, and its photos weren't kept. Attach them again to send it."
    /// What a message says that the phone couldn't keep (there are too many waiting).
    public static let tooMany = "Too many messages are waiting for your Mac on this phone. Send this once they have gone."
    /// What Home says when what waits couldn't be written down.
    public static let notKept = "Lantern couldn't save the messages waiting for your Mac on this phone. Keep the app open until they have gone."
    /// What a start says that was asked of a Mac that restarted before it answered.
    public static let unpaired = "This phone isn't paired with that Mac any more."
    public static let notReadYet = "Unlock your phone to read back the messages kept for your Mac. Until then nothing new is kept."
    public static let notRead = "Some messages kept on this phone for your Mac couldn't be read back. Check your chats for what you sent."
    public static let startMaybe = "The connection to your Mac closed before it said whether it started this chat. Check the chats on your Mac before you try again."
    public static let startUnsure = "Your Mac restarted before it said whether it started this chat. Check the chats on your Mac before you try again."
    /// What a start says whose photos weren't kept (the app closed meanwhile).
    public static let startPhotosLost = "The app closed before this chat started, and its photos weren't kept. Try again sends the words only."
    /// The most messages kept waiting (and not sent) on this phone.
    public static let outboxMax = 200
    /// What a message lost with the link to an older Mac says: that Mac can't tell a message sent twice, so it isn't sent again by itself.
    public static let maybeSent = "The connection to your Mac closed before it said whether this went. Check the chat on your Mac before you try again."
    /// How long held messages wait for a new connection's chat list before they are checked against what is known.
    static let chatsWait: Duration = .seconds(4)
    /// How long after a restarted Mac's first chat list a message whose chat isn't in it waits for the Mac to list it (it lists the
    /// chats it restores as it restores them) before it goes to Not sent.
    public static let settleWait: Duration = .seconds(15)
    /// How soon a message the Mac didn't answer in time is asked again while the link is still up (the Mac takes it once).
    public static let retryAfter: Duration = .seconds(5)
    static let notConnected = LinkError.linkLost("Not connected to your Mac.")

    public private(set) var state = SyncState()
    /// Messages that didn't go and aren't shown in a chat, oldest first: their chat couldn't be found again (it was closed, or
    /// Lantern restarted before it had a conversation), or they failed in an earlier run of the app. Kept on this phone until each is
    /// sent to a chat or let go (Home lists them).
    public var notSent: [Held] { parked.filter { !shownInChat($0) } }
    /// Why what waits couldn't be written down (nil: it was): Home says so.
    public private(set) var keepProblem: String?
    /// Some of what was kept when the app last closed couldn't be read back (nil: all of it was): Home says so.
    public private(set) var readProblem: String?
    /// Every message that didn't go, kept: those that failed in this run of the Mac's show in their chat as well, while it has them.
    private var parked: [Held] = []
    /// The chats whose follow is out, by the ask's number: the Mac answers once it has sent all the chat missed, so until then the
    /// chat may be behind and says so.
    public private(set) var catchingUp: [String: Int] = [:]
    /// The chats whose earlier messages were asked for and haven't come.
    public private(set) var loadingEarlier: Set<String> = []
    @ObservationIgnored private var asks = 0
    /// Counts the times `state` changed (a frame that changed nothing doesn't count).
    public private(set) var revision = 0

    /// Told as a message goes to a Mac that keeps lock-screen cards (the phone starts the card then), and whether it was taken.
    @ObservationIgnored public var onSending: ((String, String, String?) -> Void)?
    @ObservationIgnored public var onSent: ((String) -> Void)?
    @ObservationIgnored public var onFailed: ((String) -> Void)?
    /// Told when a connection to the Mac came up.
    @ObservationIgnored public var onConnected: (() -> Void)?
    /// Told after `state` changed.
    @ObservationIgnored public var onChange: (() -> Void)?

    @ObservationIgnored private let schedule: (@escaping @MainActor () -> Void) -> Void
    @ObservationIgnored private let now: () -> Int
    @ObservationIgnored private let newId: () -> String
    @ObservationIgnored private let store: any OutboxStore
    @ObservationIgnored private let photoStore: any PhotoStore
    @ObservationIgnored private let settleWaitFor: Duration
    @ObservationIgnored private let retryAfterFor: Duration

    @ObservationIgnored private var queue: [SyncAction] = []
    @ObservationIgnored private var scheduled = false
    /// Whether drawing is held (holdDraws), and which hold it is, so one hold's time limit can't end a later one.
    @ObservationIgnored private var drawsHeld = false
    @ObservationIgnored private var drawHolds = 0
    @ObservationIgnored private var waitingRequest = 0
    @ObservationIgnored private var session: (any MacSession)?
    @ObservationIgnored private var followed: [String] = []
    /// The screens that show each followed chat, each with how often it said it came (see `follow`).
    @ObservationIgnored private var screens: [String: [String: Int]] = [:]
    /// Chats a page of history came for since the last heartbeat: the rest may still be on its way.
    @ObservationIgnored private var paged: Set<String> = []
    /// Chats the heartbeat is following again after a follow that didn't finish (see `followAgain`).
    @ObservationIgnored private var recovering: Set<String> = []
    @ObservationIgnored private var away = false
    /// Chats closed, the latest first (see `unfollow`).
    @ObservationIgnored private var closed: [String] = []
    @ObservationIgnored private var suggested: (at: Int, value: Suggestions)?
    /// The photos of messages that didn't go, by their id, so Try again sends them too (kept while the app runs).
    @ObservationIgnored private var photos: [String: [PickedImage]] = [:]
    /// The messages this phone sent with pictures (see SentPhotos), whether what is kept of them has been read, and the line its
    /// writes and reads go in, one after another.
    @ObservationIgnored private var sentPhotos: [SentPhotos] = []
    @ObservationIgnored private var photosRead = false
    @ObservationIgnored private var photoWork: Task<Void, Never>?
    /// Pictures are asked of the Mac one message at a time, in this line.
    @ObservationIgnored private var fetchWork: Task<Void, Never>?
    /// The messages (by the Mac's name for each, with its chat) whose pictures didn't come and are to be asked for again: when
    /// the chat's turn ends or it comes again, and on a new connection.
    @ObservationIgnored private var refusedPictures: [String: String] = [:]
    /// The pictures that won't come while the app runs, by message and index: unfit, unable to be kept, let go to make room,
    /// or refused too often. (Those the Mac no longer has are written down with the message's others.) The rows read it.
    public private(set) var picturesNotHad: [String: Set<Int>] = [:]
    /// How often the Mac has answered that it hasn't a message's pictures.
    @ObservationIgnored private var picturesDenied: [String: Int] = [:]
    /// The messages being asked for now.
    @ObservationIgnored private var fetches: [String: Task<Void, Never>] = [:]
    /// Every message sent that the Mac hasn't said it took, in the order they were written, kept on this phone (see `Held`).
    @ObservationIgnored private var outbox: [Held] = []
    /// The outbox's messages being sent now (or about to be, by a start): the rest wait for the Mac.
    @ObservationIgnored private var claimed: Set<String> = []
    /// How long the Mac has to answer for a message that waits, when it isn't the usual (a chat's first message).
    @ObservationIgnored private var waits: [String: Duration] = [:]
    @ObservationIgnored private var sendingHeld = false
    /// Asked to send what waits while it was already being sent (a new connection, a new message): it goes round again.
    @ObservationIgnored private var heldAgain = false
    @ObservationIgnored private var lastKeep: Task<Bool, Never>?
    /// Bumped when the phone forgets its Mac: a write asked for before then doesn't land after.
    @ObservationIgnored private var era = 0
    /// The messages the Mac told of (its copy carried their id): they went, whatever became of their ask.
    @ObservationIgnored private var delivered: Set<String> = []
    /// The Mac run whose chat list has been seen, and whether it has had time to list the chats it restores (see `settleWait`).
    @ObservationIgnored private var listedEpoch: Int?
    /// The chats in the last list, and the run it was of (see `leftTheList`).
    @ObservationIgnored private var listedSlots: (epoch: Int?, slots: Set<String>) = (nil, [])
    /// Chats the last list didn't have that the one before did.
    @ObservationIgnored private var missingOnce: Set<String> = []
    @ObservationIgnored private var runSettled = false
    /// Reading back what was kept, or done with it (read, or let go on Unpair).
    @ObservationIgnored private var restoring = false
    /// The read going now: a hold, a Reply or Unpair waits for it rather than guessing.
    @ObservationIgnored private var reading: Task<Void, Never>?
    /// The Mac run this phone last spoke to, kept between launches.
    @ObservationIgnored private var lastEpoch: Int?
    /// Done once what waited when the app last closed has been read back: nothing is saved or sent before it.
    @ObservationIgnored private var restored: Gate
    /// The chat list a new connection starts with (the Mac sends it first): what waited is checked against it before it goes.
    @ObservationIgnored private var freshChats = Gate(open: true)
    @ObservationIgnored private var starting: [String: KeptStart] = [:]
    /// The threads the Mac just agreed to mark done or open again, until its list says so too (see `resolveThread`).
    @ObservationIgnored private var marked: [String: MarkedThread] = [:]
    @ObservationIgnored private var markCount = 0
    /// How long that is waited for.
    public static let markStands: Duration = .seconds(10)
    private let markStandsFor: Duration
    /// A chat's first message while it goes: what is sent after it in the same chat waits for it, so they arrive in order.
    @ObservationIgnored private var firstGoing: [String: Task<Void, Never>] = [:]

    /// How long what the Mac pushes gathers before it is drawn: a burst (a busy chat's steps, a page of words) lands as one calm
    /// redraw, about twenty a second, instead of one per piece as it arrives, which flashed (the RN app waited a frame).
    public static let drawEvery: Duration = .milliseconds(50)

    public init(
        schedule: @escaping (@escaping @MainActor () -> Void) -> Void = { fn in
            Task { @MainActor in
                try? await Task.sleep(for: Sync.drawEvery)
                fn()
            }
        },
        now: @escaping () -> Int = { Int(Date().timeIntervalSince1970 * 1000) },
        newId: (() -> String)? = nil,
        outbox: any OutboxStore = NoOutbox(),
        pictures: any PhotoStore = NoPhotos(),
        settleWait: Duration = Sync.settleWait,
        retryAfter: Duration = Sync.retryAfter,
        markStands: Duration = Sync.markStands
    ) {
        markStandsFor = markStands
        self.settleWaitFor = settleWait
        self.retryAfterFor = retryAfter
        // Nothing is written before what was kept is read back (restoreHeld), or it would be written over.
        restored = Gate(open: outbox is NoOutbox)
        self.schedule = schedule
        self.now = now
        var ids = 0
        self.newId = newId ?? {
            ids += 1
            return "m-\(String(Int(Date().timeIntervalSince1970 * 1000), radix: 36))-\(String(ids, radix: 36))"
        }
        store = outbox
        photoStore = pictures
    }


    // MARK: State

    /// Queues an action for the next frame (what the Mac pushes, the user's sends and the screens' tests all come through here).
    public func apply(_ action: SyncAction) {
        queue.append(action)
        if scheduled { return }
        scheduled = true
        schedule { [weak self] in self?.drawDue() }
    }

    private func drawDue() {
        if !drawsHeld { flush() }
    }

    /// While the chat glides to its foot nothing the Mac pushes is drawn: redrawing a long chat takes far longer than a frame,
    /// and a reply streaming in would leave the glide a few frames of its way. What comes is gathered, and drawn at the release,
    /// or after `most` should no release come. (What is asked for outright, by flush, is still drawn.)
    public func holdDraws(most: Duration) {
        drawsHeld = true
        drawHolds += 1
        let hold = drawHolds
        Task { [weak self] in
            try? await Task.sleep(for: most)
            guard let self, hold == drawHolds else { return }
            releaseDraws()
        }
    }

    public func releaseDraws() {
        guard drawsHeld else { return }
        drawsHeld = false
        drawHolds += 1
        flush()
    }

    /// Applies what is queued now (tests call it instead of waiting for a frame).
    public func flush() {
        scheduled = false
        guard !queue.isEmpty else { return }
        let actions = queue
        queue = []
        var next = actions.reduce(state) { reduce($0, $1) }
        placePhotos(&next)
        // Only a real change is written: SwiftUI redraws what reads `state` on every write.
        if next != state {
            state = next
            revision += 1
            onChange?()
        }
    }

    #if DEBUG
        @ObservationIgnored private var pretended: [String]?

        /// Says what a Mac can do with none behind it (screenshots and tests only).
        /// Nil: as before any Mac has answered.
        public func pretend(features: [String]?) {
            pretended = features
        }

        /// Puts messages in Not sent with no Mac behind them (screenshots and previews only).
        public func pretendNotSent(_ list: [Held]) {
            parked = list
        }

        /// Puts a chat's messages in place with no Mac behind them (screenshots and previews only).
        public func pretend(_ view: ChatView, for slot: String) {
            state.views[slot] = view
            revision += 1
        }
    #endif

    /// Whether this Mac says it can do `feature` (Welcome's features); an older Mac ends the connection at a request it doesn't know.
    public func has(_ feature: String) -> Bool {
        features.contains(feature)
    }

    public var hasControls: Bool { has("controls") }

    /// What this Mac says it can do; empty with no session.
    public var features: [String] {
        #if DEBUG
            if let pretended { return pretended }
        #endif
        return session?.welcome.features ?? []
    }

    private func ask(_ request: Request, within wait: Duration? = nil) async throws -> JSONValue? {
        guard let session else { throw Self.notConnected }
        return try await session.ask(request, within: wait)
    }

    private func ask<T: Decodable>(_ request: Request, as _: T.Type, within wait: Duration? = nil) async throws -> T {
        let value = try await ask(request, within: wait) ?? .null
        return try JSONDecoder().decode(T.self, from: JSONEncoder().encode(value))
    }

    /// Asks for what may not come back as asked: nil when it isn't a `T`.
    private func askLoose<T: Decodable>(_ request: Request, as _: T.Type, within wait: Duration? = nil) async throws -> T? {
        let value = try await ask(request, within: wait) ?? .null
        return try? JSONDecoder().decode(T.self, from: JSONEncoder().encode(value))
    }

    private func need(_ feature: String, _ why: String) throws {
        if !has(feature) { throw SyncError(why) }
    }

    // MARK: The connection

    /// What the Mac pushed (Connection's onPushed). A chat list that moved on also refreshes what waits on you.
    public func onPushed(_ msg: ServerMessage) {
        switch msg {
        case let .chats(said):
            let c = ServerMessage.Chats(chats: withMarks(said.chats))
            learnSessions(c.chats)
            let statuses = { (cs: [RemoteChat]) in cs.map { "\($0.slot):\($0.status)" } }
            // A prompt that comes right after another was answered leaves the status as it was: while a chat needs the user, every
            // list asks.
            if statuses(c.chats) != statuses(state.chats) || c.chats.contains(where: { $0.status == .needsYou }) {
                Task { await self.refreshWaiting() }
            }
            let started = mayHaveStarted(c.chats)
            // Messages that waited for the Mac are checked against it: in the state before they are looked at.
            apply(.pushed(.chats(c)))
            // Before what waited is sent, so that it goes with the note that asks for cards.
            for slot in started { tellHighlights(slot) }
            if !freshChats.isOpen || hasWaiting { flush() }
            freshChats.open()
            listed()
            leftTheList(c.chats)
            // A list that moved on may have the chat one waits for (a restarted Mac lists the chats it restores as it goes).
            if hasWaiting { Task { await self.sendHeld() } }
            return
        case let .event(e):
            told([e.event])
        case let .reset(r):
            paged.insert(r.slot)
            told(r.events)
        default:
            break
        }
        apply(.pushed(msg))
        if case let .reset(r) = msg, r.done {
            askRefusedPictures(r.slot)
            Task { await self.refreshWaiting() }
        }
        // By its end the Mac has written down every message of the turn.
        if case let .event(e) = msg, case .turnDone = e.event { askRefusedPictures(e.slot) }
    }

    /// Forgets everything (the phone was unpaired): the next Mac starts from nothing.
    public func reset() {
        era += 1
        listedSlots = (nil, [])
        missingOnce = []
        queue = []
        outbox = []
        starting = [:]
        firstGoing = [:]
        parked = []
        delivered = []
        claimed = []
        waits = [:]
        photos = [:]
        sentPhotos = []
        photosRead = false
        refusedPictures = [:]
        picturesNotHad = [:]
        picturesDenied = [:]
        fetches = [:]
        lastEpoch = nil
        session = nil
        highlighted = []
        followed = []
        screens = [:]
        paged = []
        recovering = []
        closed = []
        catchingUp = [:]
        loadingEarlier = []
        state = SyncState()
        revision += 1
        onChange?()
    }

    /// Forgets the Mac (unpaired): what waits for it is let go, and nothing written before then lands after it is wiped.
    public func forgetKept() async {
        reset()
        // A write going now lands before the wipe. One waiting for what was kept to be read back never will (era), so it isn't
        // waited for.
        if restored.isOpen { _ = await lastKeep?.value }
        store.forget()
        // After whatever was being written of them.
        onPhotos { await self.photoStore.forget() }
        await picturesKept()
        // Nothing is left to read back: what is kept from now on is the next Mac's.
        restoring = true
        readProblem = nil
        restored.open()
    }

    /// A connection came up (Connection's onSession): follow the same chats from where they were, and send what waited for it.
    public func onSession(_ session: any MacSession) {
        retryRestore()
        self.session = session
        askRefusedPictures(nil)
        apply(.welcome(epoch: session.welcome.epoch))
        flush()
        // Lantern restarted: a chat's name may be another chat's now, so what failed in the last run doesn't stay (with Try again)
        // under it. It is under Not sent, where the user picks the chat it goes to.
        for held in parked where held.epoch != session.welcome.epoch && shownInChat(held) {
            apply(.letGo(slot: held.slot, clientId: held.clientId))
        }
        // The chat list this connection starts with is what held messages are checked against.
        freshChats.open()
        freshChats = Gate()
        if lastEpoch != session.welcome.epoch {
            lastEpoch = session.welcome.epoch
            keep()
        }
        if !away { for slot in followed { subscribe(slot) } }
        // Starts whose ask was lost with the last link go on by themselves.
        for kept in starting.values.sorted(by: { $0.id < $1.id }) where kept.linkLost { resumeStart(kept) }
        Task {
            await self.sendHeld()
        }
        Task { await self.refreshWaiting() }
        Task { await self.refreshWork() }
        Task { await self.refreshWebCards() }
        onConnected?()
    }

    private func subscribe(_ slot: String) {
        apply(.loadStarted(slot: slot))
        flush()
        tellHighlights(slot)
        // A chat whose pages stopped coming part way (the link dropped between them) starts over: its first page already gave
        // the chat's latest number, and asking from there would skip the pages that never came.
        let view = state.views[slot]
        let after = view.map { $0.resetting ? 0 : $0.seq } ?? 0
        let request = Request.subscribe(.init(after: after, epoch: state.epoch ?? 0, slot: slot))
        asks += 1
        let asked = asks
        catchingUp[slot] = asked
        Task {
            // Only the latest follow of a chat says when it is done (a connection coming back follows it again).
            defer { if self.catchingUp[slot] == asked { self.catchingUp[slot] = nil } }
            do {
                _ = try await self.ask(request)
            } catch {
                // A failure is the chat's to show (it has nothing else to show), not swallowed.
                let why = words(error)
                self.apply(.loadFailed(slot: slot, why: why.isEmpty ? "Couldn't load this chat." : why))
            }
        }
    }

    /// Asks again for a chat whose history didn't come.
    public func retryLoad(_ slot: String) {
        if followed.contains(slot) { subscribe(slot) }
    }

    /// The app went to the back (true) or came to the front. The Mac doesn't push about a chat a phone follows, since it is being
    /// looked at: the chats are let go of while it is away, and followed again, from where they were, when it is back.
    public func setAway(_ away: Bool) {
        // What was kept couldn't be read when the app started (the phone was locked): it is tried again in front, whether or not
        // the app was known to be away before (started in the background, it may never have been told).
        if !away { retryRestore() }
        guard away != self.away else { return }
        self.away = away
        // Back in front, the link may have died meanwhile: the chats are followed again once it is known to work (`onStillUp`),
        // or by the connection dialled in its place (`onSession`).
        guard away, session != nil else { return }
        for slot in followed { Task { _ = try? await self.ask(.unsubscribe(.init(slot: slot))) } }
    }

    /// Back in front, the connection it had still works (Connection's onStillUp): follow the open chats again.
    public func onStillUp(_ session: any MacSession) {
        guard !away, session === self.session else { return }
        for slot in followed { subscribe(slot) }
    }

    /// Now and then while in front, the Mac answered (Connection's onHeartbeat): what a push should have told and didn't is made up
    /// for. The open chats are followed again from where they are (the Mac sends only what they missed, so nothing shows when
    /// they missed nothing), and what waits is asked for.
    public func onHeartbeat(_ session: any MacSession) {
        guard !away, session === self.session else { return }
        flush()
        let paging = paged
        paged = []
        for slot in followed {
            // One still coming is left to come.
            guard catchingUp[slot] == nil else { continue }
            let view = state.views[slot]
            // A follow that was refused (Lantern restarting hasn't listed the chat yet), failed or stopped part way: the Mac
            // pushes nothing about the chat, so it would stay as it was until it was opened again.
            if view == nil || view?.loaded == false || view?.loadError != nil || (view?.resetting == true && !paging.contains(slot)) {
                followAgain(slot)
                continue
            }
            guard let view, view.seq > 0, !view.resetting else { continue }
            let request = Request.subscribe(.init(after: view.seq, epoch: state.epoch ?? 0, slot: slot))
            Task {
                // Closed since: following it now would leave the Mac thinking it is looked at.
                guard !self.away, self.followed.contains(slot) else { return }
                do {
                    // A real Mac answers with nothing: only a refusal or a failure is left unsaid.
                    _ = try await self.ask(request)
                    self.tellHighlights(slot)
                } catch {}
            }
        }
        Task { await self.refreshWaiting() }
    }

    /// Follows a chat again without saying so: what it shows stays, with its words if it couldn't load, until the Mac answers.
    private func followAgain(_ slot: String) {
        guard !recovering.contains(slot) else { return }
        recovering.insert(slot)
        let view = state.views[slot]
        let after = view.map { $0.resetting ? 0 : $0.seq } ?? 0
        let request = Request.subscribe(.init(after: after, epoch: state.epoch ?? 0, slot: slot))
        Task {
            defer { self.recovering.remove(slot) }
            guard !self.away, self.followed.contains(slot) else { return }
            do {
                _ = try await self.ask(request)
                // It answered: the words that said it couldn't load go.
                self.apply(.loadStarted(slot: slot))
                self.tellHighlights(slot)
            } catch {
                // Still not: the next beat asks again.
            }
        }
    }

    /// Opens a chat: its events come from now on, until the last screen that shows it closes (`unfollow`). A screen that takes
    /// another's place comes before the other goes, so each is counted by its own name: one that says twice that it left can't
    /// take another's chat with it.
    public func follow(_ slot: String, screen: String = "") {
        screens[slot, default: [:]][screen, default: 0] += 1
        guard !followed.contains(slot) else { return }
        followed.append(slot)
        if !away { subscribe(slot) }
    }

    public func unfollow(_ slot: String, screen: String = "") {
        if let count = screens[slot]?[screen] { screens[slot]?[screen] = count > 1 ? count - 1 : nil }
        guard screens[slot]?.isEmpty ?? true else { return }
        screens[slot] = nil
        followed.removeAll { $0 == slot }
        Task { _ = try? await self.ask(.unsubscribe(.init(slot: slot))) }
        // The last few chats closed keep their messages, so going back to one is instant; older ones are let go.
        closed = [slot] + closed.filter { $0 != slot }
        if closed.count > Self.keepClosed {
            for old in closed[Self.keepClosed...] where !followed.contains(old) { apply(.forget(slot: old)) }
            closed = Array(closed.prefix(Self.keepClosed))
        }
    }

    // MARK: What waits, and what the Mac pushes as it changes

    public func refreshWaiting() async {
        flush()
        let asked = session
        waitingRequest += 1
        let request = waitingRequest
        var observed: [String: [String]] = [:]
        for (slot, view) in state.views { observed[slot] = view.openPrompts.map(\.id) }
        do {
            let list = try await ask(.listWaiting, as: [Waiting].self)
            if asked === session, request == waitingRequest { apply(.waiting(list, observed: observed)) }
        } catch {
            // Not connected: it is asked again when a connection comes up. Connected but it failed: what was known stays, and
            // Home shows that rather than waiting for ever on an answer that isn't coming.
            if asked === session, request == waitingRequest, session != nil { apply(.waiting(state.waiting, observed: [:])) }
        }
    }

    /// Whether the Mac shares its One project.
    public var followsSingle: Bool { has("single") }

    /// Shows only `project` on the Mac and here, or every project (nil). Nothing changes here until the Mac says it back.
    public func setSingle(_ project: String?) async throws {
        try need("single", "Update Lantern on your Mac to show one project.")
        _ = try await ask(.setSingle(.init(project: project)))
    }

    /// Asks for Your work, from a Mac that has it (it pushes it as it changes; this is for the first time).
    public func refreshWork() async {
        guard has("work"), let work = try? await ask(.work, as: RemoteWork.self) else { return }
        apply(.work(work))
    }

    /// Asks the Mac to do the step of the item `key`, as it was shown (`sig`). Says what the Mac did; throws why it didn't.
    public func workStep(_ key: String, sig: String) async throws -> RemoteWorkStep {
        try need("work", "Update Lantern on your Mac to do that from here.")
        return try await ask(.workStep(.init(key: key, sig: sig)), as: RemoteWorkStep.self, within: Self.slowWait)
    }

    /// Asks the Mac to look at git, GitHub and Linear again; what it finds comes as Your work changes.
    public func workRefresh() async throws {
        guard has("work") else { return }
        _ = try await ask(.workRefresh)
    }

    /// Asks for the work web Claude sent that waits for a Run (the Mac pushes them as they change).
    public func refreshWebCards() async {
        guard has("webclaude"), let cards = try? await ask(.webCards, as: [RemoteWebCard].self) else { return }
        apply(.webCards(cards))
    }

    /// Runs (or declines) web Claude's card `id`: in `project` when the user picked one, else the card's own.
    public func webRun(_ id: String, run: Bool, project: String? = nil) async throws {
        try need("webclaude", "Update Lantern on your Mac to do that from here.")
        _ = try await ask(.webRun(.init(id: id, project: project, run: run)), within: Self.slowWait)
    }

    // MARK: Messages

    /// A message written while the Mac can't be reached: it shows as waiting, kept on the phone, and goes once a connection is up.
    /// False when the phone can't keep it (too many wait).
    @discardableResult
    public func hold(_ slot: String, _ text: String) -> Bool {
        retryRestore()
        guard let held = enqueue(slot, text, clientId: newId(), at: now()) else { return false }
        apply(.held(slot: slot, clientId: held.clientId, text: text, at: held.at))
        return true
    }

    /// Puts a message in the outbox (in place of the one with its id: Try again), with what is known of its chat now, and keeps it.
    /// Nil when too many wait already: it is said at once, never dropped later.
    @discardableResult
    private func enqueue(_ slot: String, _ text: String, clientId: String, at: Int, images: Int = 0) -> Held? {
        let chat = state.chats.first { $0.slot == slot }
        let held = Held(slot: slot, text: text, clientId: clientId, epoch: state.epoch ?? lastEpoch, at: at, project: chat?.project,
                        projectKnown: chat != nil, session: chat?.session, images: images)
        if let i = outbox.firstIndex(where: { $0.clientId == clientId }) {
            outbox[i] = held
        } else {
            guard outbox.count + parked.count < Self.outboxMax else { return nil }
            outbox.append(held)
        }
        keep()
        return held
    }

    /// Takes a message out of the outbox: it went.
    private func drop(_ clientId: String) {
        waits[clientId] = nil
        guard outbox.contains(where: { $0.clientId == clientId }) else { return }
        outbox.removeAll { $0.clientId == clientId }
        keep()
    }

    /// A message that didn't go: out of the outbox, into Not sent, with why (nil: its chat couldn't be found). Home lists it unless
    /// its chat shows it as not sent (see `shownInChat`).
    private func park(_ held: Held, why: String?) {
        var held = held
        held.why = why
        outbox.removeAll { $0.clientId == held.clientId }
        waits[held.clientId] = nil
        parked.removeAll { $0.clientId == held.clientId }
        parked.append(held)
        keep()
    }

    /// Takes a message out of Not sent (it goes again, or is let go).
    @discardableResult
    private func unpark(_ clientId: String) -> Held? {
        guard let held = parked.first(where: { $0.clientId == clientId }) else { return nil }
        parked.removeAll { $0.clientId == clientId }
        keep()
        return held
    }

    /// Whether a chat shows it as not sent (with Try again): a view the app still has, of the Mac run it failed in.
    private func shownInChat(_ held: Held) -> Bool {
        state.views[held.slot]?.items.contains { item in
            if case let .user(u) = item { u.id == "local-\(held.clientId)" && u.failed != nil } else { false }
        } ?? false
    }

    /// The Mac told of messages this phone sent (its copies carry their ids): they went, whatever became of their asks.
    private func told(_ events: [RemoteEvent]) {
        for case let .userText(e) in events {
            guard let by = e.sentBy, let colon = by.lastIndex(of: ":") else { continue }
            let cid = String(by[by.index(after: colon)...])
            guard outbox.contains(where: { $0.clientId == cid }) || parked.contains(where: { $0.clientId == cid }) else { continue }
            delivered.insert(cid)
            drop(cid)
            unpark(cid)
        }
    }

    /// Whether anything waits that a chat list could send: in the outbox, or in Not sent for want of its chat.
    private var hasWaiting: Bool {
        !outbox.isEmpty || parked.contains { $0.why == nil }
    }

    /// A chat this run listed is gone from its list (closed on the Mac): what didn't go in it leaves it for Not sent, where the
    /// user picks another chat, instead of staying in a chat that can't be found.
    private func leftTheList(_ chats: [RemoteChat]) {
        let slots = Set(chats.map(\.slot))
        if listedSlots.epoch == state.epoch {
            // Going to sleep, a chat is out of one list and back in the next: only out of two lists running is it closed.
            let missing = listedSlots.slots.union(missingOnce).subtracting(slots)
            let closed = missing.intersection(missingOnce)
            for held in parked where closed.contains(held.slot) && shownInChat(held) {
                apply(.letGo(slot: held.slot, clientId: held.clientId))
            }
            missingOnce = missing.subtracting(closed)
        } else {
            missingOnce = []
        }
        listedSlots = (state.epoch, slots)
    }

    /// The first list of a Mac run: the chats it restores have a while to be listed before what waits for one gives up on it.
    private func listed() {
        guard let epoch = state.epoch, listedEpoch != epoch else { return }
        listedEpoch = epoch
        runSettled = false
        let wait = settleWaitFor
        Task {
            try? await Task.sleep(for: wait)
            guard self.listedEpoch == epoch else { return }
            self.runSettled = true
            if self.hasWaiting { await self.sendHeld() }
        }
    }

    /// What waits follows its chat's conversation as the Mac names it (a chat that hadn't answered anything yet) or changes it
    /// (cleared, or another one), while the chat is still that run's: after a restart it is found by it.
    private func learnSessions(_ chats: [RemoteChat]) {
        var learnt = false
        for i in outbox.indices where outbox[i].epoch != nil && outbox[i].epoch == state.epoch {
            guard let chat = chats.first(where: { $0.slot == outbox[i].slot }), let session = chat.session, session != outbox[i].session,
                  !outbox[i].projectKnown || chat.project == outbox[i].project else { continue }
            outbox[i].session = session
            learnt = true
        }
        if learnt { keep() }
    }

    private func keep() {
        let before = lastKeep
        let era = era
        lastKeep = Task {
            _ = await before?.value
            await self.restored.wait(within: .seconds(3600))
            guard era == self.era else { return true }
            // Still not read back: written once it is (it writes everything then), never over it.
            guard self.restored.isOpen else { return false }
            let starts = self.starting.values.filter { $0.slot == nil }.sorted { $0.at < $1.at }.map {
                HeldStart(id: $0.id, project: $0.project, projectName: $0.projectName, text: $0.text, queued: $0.queued, clientId: $0.clientId,
                          at: $0.at, choice: $0.choice, images: max($0.images.count, $0.imageCount), asked: $0.asked, askedOf: $0.askedOf)
            }
            let ok = await self.store.save(Kept(held: self.outbox, epoch: self.lastEpoch, notSent: self.parked, starts: starts))
            self.keepProblem = ok ? nil : Self.notKept
            return ok
        }
    }

    /// Starts reading back what was kept, when it couldn't be before (locked) and isn't being now.
    private func retryRestore() {
        readPhotos()
        guard !restored.isOpen, !restoring else { return }
        restoring = true
        reading = Task {
            await self.readBack()
            self.reading = nil
        }
    }

    /// Once what waits is written down (the app may be put to sleep as soon as a notification's reply is handed over): whether it was.
    /// What was kept and not read back yet is read first (nothing is written before it); still locked, it wasn't.
    @discardableResult
    public func outboxKept() async -> Bool {
        retryRestore()
        await reading?.value
        guard restored.isOpen else { return false }
        return await lastKeep?.value ?? true
    }

    /// At launch: what waited when the app last closed shows again, waiting as it was, before anything written since; what didn't
    /// go is under Not sent (the chats it was shown in were the app's last run's); and the new chats not made yet are back.
    public func restoreHeld() async {
        // Read back once: read again, a copy older than what is in memory would bring back what went or was let go.
        retryRestore()
        await reading?.value
    }

    private func readBack() async {
        let era = era
        let kept: Kept
        do {
            kept = try await store.load()
        } catch {
            // There but not readable yet (the phone hasn't been unlocked since it started): nothing is written over it, Home says
            // so, and it is read again at the next chance (the app in front, the Mac connecting, a message sent, the unlock).
            guard era == self.era else { return }
            restoring = false
            readProblem = Self.notReadYet
            return
        }
        // Unpaired meanwhile: what was read was that Mac's.
        guard era == self.era else { return }
        readProblem = store.partlyRead ? Self.notRead : nil
        if lastEpoch == nil { lastEpoch = kept.epoch }
        let back = kept.held.filter { h in !outbox.contains { $0.clientId == h.clientId } }
        for h in back { apply(.held(slot: h.slot, clientId: h.clientId, text: h.text, at: h.at)) }
        outbox = (back + outbox).sorted { $0.at < $1.at }
        parked = kept.notSent.filter { h in !parked.contains { $0.clientId == h.clientId } } + parked
        for start in kept.starts where starting[start.id] == nil { restoreStart(start) }
        restored.open()
        keep()
        // Connected before they were read back: they go now.
        if session != nil, hasWaiting { Task { await self.sendHeld() } }
    }

    private enum Match {
        case chat(RemoteChat)
        /// Not known yet: the Mac's list for this connection hasn't come, or a restarted Mac may still list it.
        case wait
        /// Its chat isn't there (closed, another project's now, or it can't be told which).
        case gone
    }

    /// The chat a message that waited is for now, only ever from the list of the Mac run this connection is to: in the run it was
    /// written for, its own slot; after Lantern restarted, the one chat with its conversation, whatever it is called now. Either way
    /// only in the project it was written in.
    private func match(_ held: Held) -> Match {
        guard let epoch = state.epoch, state.chatsEpoch == epoch, freshChats.isOpen else { return .wait }
        let fits = { (chat: RemoteChat) in !held.projectKnown || chat.project == held.project }
        if held.epoch == epoch {
            return state.chats.first { $0.slot == held.slot && fits($0) }.map(Match.chat) ?? .gone
        }
        if let session = held.session {
            let found = state.chats.filter { $0.session == session && fits($0) }
            if found.count == 1 { return .chat(found[0]) }
            // Two chats with one conversation (a thread before its own start): which one isn't guessed.
            if found.count > 1 { return .gone }
        }
        return runSettled ? .gone : .wait
    }

    /// Sends what waited for the Mac, one after another so they arrive in the order written, and only to the chat it was
    /// written for (found again by its conversation when Lantern restarted): one whose chat can't be told isn't sent to whatever
    /// has its old name; it leaves the chat for Not sent, where the user picks the chat it goes to.
    private func sendHeld() async {
        if sendingHeld {
            heldAgain = true
            return
        }
        sendingHeld = true
        defer { sendingHeld = false }
        repeat {
            heldAgain = false
            await sendHeldOnce()
        } while heldAgain && session != nil
    }

    private func sendHeldOnce() async {
        // Not read back yet: it goes once it is (restoreHeld sends what waits then).
        guard restored.isOpen, session != nil else { return }
        flush()
        // In Not sent for want of its chat, and the chat is listed now: it goes after all.
        for held in parked where held.why == nil {
            guard case .chat = match(held) else { continue }
            unpark(held.clientId)
            outbox.append(held)
            outbox.sort { $0.at < $1.at }
            keep()
        }
        var later: Set<String> = []
        while session != nil, let held = outbox.first(where: { !claimed.contains($0.clientId) && !later.contains($0.clientId) }) {
            let chat: RemoteChat
            switch match(held) {
            case .wait:
                later.insert(held.clientId)
                continue
            case .gone:
                park(held, why: nil)
                apply(.letGo(slot: held.slot, clientId: held.clientId))
                continue
            case let .chat(c):
                chat = c
            }
            let images = photos[held.clientId] ?? []
            if held.images > 0, images.isEmpty {
                park(held, why: Self.photosLost)
                apply(.letGo(slot: held.slot, clientId: held.clientId))
                continue
            }
            if held.tried, !has("sendline") {
                park(held, why: Self.maybeSent)
                apply(.letGo(slot: held.slot, clientId: held.clientId))
                continue
            }
            // Lantern restarted and named the chat afresh: the message goes with it, and is for this run now.
            if chat.slot != held.slot { apply(.moved(from: held.slot, to: chat.slot, clientId: held.clientId)) }
            if let i = outbox.firstIndex(where: { $0.clientId == held.clientId }) {
                outbox[i].slot = chat.slot
                outbox[i].epoch = state.epoch
                outbox[i].session = chat.session ?? held.session
                keep()
            }
            claimed.insert(held.clientId)
            apply(.sending(slot: chat.slot, clientId: held.clientId, text: held.text, at: held.at, thumbs: images.map(\.uri)))
            if let first = firstGoing[chat.slot] { await first.value }
            let went = await deliver(chat.slot, held.text, images, held.clientId, waits[held.clientId])
            claimed.remove(held.clientId)
            // The link went again: the rest wait for the next one.
            if went == .waits { return }
        }
    }

    /// Sends a message (with `images`, when it has some): it shows at once, and is kept on this phone until the Mac took it. With no
    /// link to the Mac, or behind messages that wait for it, it waits too and goes once the Mac is back; if the Mac refused it, it
    /// says why (its photos are kept for Try again). In a chat whose first message is still going, it goes after that one. `wait`:
    /// how long the Mac has to answer.
    public func send(_ slot: String, _ text: String, images: [PickedImage] = [], clientId: String? = nil, wait: Duration? = nil) async {
        retryRestore()
        let clientId = clientId ?? newId()
        let at = now()
        unpark(clientId)
        apply(.sending(slot: slot, clientId: clientId, text: text, at: at, thumbs: images.map(\.uri)))
        guard enqueue(slot, text, clientId: clientId, at: at, images: images.count) != nil else {
            apply(.sendFailed(slot: slot, clientId: clientId, error: Self.tooMany))
            return
        }
        if !images.isEmpty {
            photos[clientId] = images
            keepPhotos(clientId, slot: slot, text: text, images: images)
        }
        if let wait { waits[clientId] = wait }
        if session == nil || !restored.isOpen || sendingHeld || outbox.contains(where: { $0.clientId != clientId && !claimed.contains($0.clientId) }) {
            apply(.held(slot: slot, clientId: clientId, text: text, at: at))
            if session != nil { Task { await self.sendHeld() } }
            return
        }
        claimed.insert(clientId)
        defer { claimed.remove(clientId) }
        if let first = firstGoing[slot] { await first.value }
        _ = await deliver(slot, text, images, clientId, wait ?? waits[clientId])
    }

    /// Sends a message from Not sent to the chat the user picked, under a new id: its own may be the Mac's already (it went to the
    /// chat it was for before Lantern restarted), and the Mac would take it as sent. Photos the app no longer has stay behind.
    public func sendNotSent(_ clientId: String, to slot: String) async {
        guard let held = unpark(clientId) else { return }
        let images = photos.removeValue(forKey: clientId) ?? []
        dropPhotos(clientId)
        await send(slot, held.text, images: images)
    }

    /// Whether this phone still has the photos of a message (they are kept while the app runs only).
    public func photosKept(_ clientId: String) -> Bool {
        photos[clientId]?.isEmpty == false
    }

    /// Lets go of a message that couldn't go (the user copied it, or doesn't want it any more).
    public func dismissNotSent(_ clientId: String) {
        guard unpark(clientId) != nil else { return }
        photos[clientId] = nil
        dropPhotos(clientId)
    }

    /// Sends again a message that didn't go, in its own place and under its own id.
    public func retry(_ slot: String, itemId: String) async {
        guard let item = state.views[slot]?.items.first(where: { $0.kind == .user && $0.id == itemId }), case let .user(u) = item,
              u.failed != nil, !u.stale, u.id.hasPrefix("local-") else { return }
        let clientId = String(u.id.dropFirst("local-".count))
        // Failed in another run of the Mac's: this chat's name may be another chat's now. It goes under Not sent instead.
        if let held = parked.first(where: { $0.clientId == clientId }), let epoch = state.epoch, held.epoch != epoch {
            apply(.letGo(slot: slot, clientId: clientId))
            return
        }
        await send(slot, u.text, images: photos[clientId] ?? [], clientId: clientId)
    }

    /// Sends a message already shown as sending, and kept in the outbox: whether it went, waits for the Mac, or was refused (it
    /// says why in its chat, its photos are kept for Try again, and it is kept under Not sent should the app close).
    private func deliver(_ slot: String, _ text: String, _ images: [PickedImage], _ clientId: String, _ wait: Duration?) async -> Delivery {
        let line = has("sendline")
        var carded = false
        // A Mac that can't tell a message sent twice: it isn't sent this one again by itself, should the app close meanwhile.
        if !line, let i = outbox.firstIndex(where: { $0.clientId == clientId }), !outbox[i].tried {
            outbox[i].tried = true
            keep()
        }
        let since = outbox.first { $0.clientId == clientId }?.at ?? now()
        let asked = session
        let era = era
        do {
            // Only to a Mac that says it takes them: an older one would send the words and say nothing of the pictures.
            if !images.isEmpty, !has("images") { throw SyncError("This Mac can't take photos yet. Update Lantern on it.") }
            // A Mac that keeps cards: the card starts now, while the app is in front, not when the Mac has answered.
            if has("liveactivity") {
                carded = true
                onSending?(clientId, slot, state.chats.first { $0.slot == slot }?.project)
            }
            // Photos are megabytes to get across, so the Mac has longer to answer than for words.
            let request = Request.send(.init(clientId: clientId, images: images.isEmpty ? nil : images.map(\.remote), slot: slot, text: text))
            _ = try await ask(request, within: wait ?? (images.isEmpty ? nil : Session.uploadWait))
            photos[clientId] = nil
            tookPhotos(clientId)
            drop(clientId)
            // It went, or the Mac had it already (told of it, or from before a restart): it stops showing as going.
            apply(.sent(slot: slot, clientId: clientId, since: since))
            if carded { onSent?(clientId) }
            return .went
        } catch {
            if carded { onFailed?(clientId) }
            // The phone was unpaired meanwhile: it was for that Mac, and is let go with the rest.
            guard era == self.era else { return .refused }
            // The Mac told of it meanwhile: it went.
            if delivered.contains(clientId) {
                photos[clientId] = nil
                return .went
            }
            if !images.isEmpty { photos[clientId] = images }
            // Lost with the link, to a Mac that keeps a line: it goes again by the same id once the Mac is back, and the Mac takes it
            // once (even after Lantern restarted). It says it waits, as one written while the Mac couldn't be reached does.
            if line, lostWithLink(error), outbox.contains(where: { $0.clientId == clientId }) {
                apply(.held(slot: slot, clientId: clientId, text: text, at: since))
                // The Mac didn't answer in time over a link that is still up: asked again soon, not only at the next connection.
                if case .noReply? = error as? LinkError {
                    let after = retryAfterFor
                    Task {
                        try? await Task.sleep(for: after)
                        if self.session != nil, self.session === asked { await self.sendHeld() }
                    }
                }
                return .waits
            }
            let held = outbox.first { $0.clientId == clientId } ?? unsentHeld(slot, text, clientId, at: since)
            park(held, why: words(error))
            apply(.sendFailed(slot: slot, clientId: clientId, error: words(error)))
            return .refused
        }
    }

    /// A message as the outbox keeps it, for one that wasn't in it.
    private func unsentHeld(_ slot: String, _ text: String, _ clientId: String, at: Int) -> Held {
        let chat = state.chats.first { $0.slot == slot }
        return Held(slot: slot, text: text, clientId: clientId, epoch: state.epoch, at: at, project: chat?.project, projectKnown: chat != nil, session: chat?.session)
    }

    /// Whether the Mac answers over this connection now (a round trip), which a connection that looks up may not.
    public func alive() async -> Bool {
        (try? await ask(.listWaiting, within: .seconds(4))) != nil
    }

    /// A notification's Reply: true once it went. When the Mac can't be reached (or the link went with it), it waits on this
    /// phone like any message, shown in its chat, and goes once the Mac is back: false. Throws why the Mac refused it (it is kept
    /// under Not sent), or that the phone couldn't keep it.
    public func sendReply(_ slot: String, _ text: String) async throws -> Bool {
        // Started for the Reply, what was kept may not be read back yet (it was locked): it is now, before anything is kept.
        let era = era
        await restoreHeld()
        // Unpaired meanwhile: it was for that Mac.
        guard era == self.era else { throw SyncError(Self.unpaired) }
        let clientId = newId()
        let at = now()
        guard enqueue(slot, text, clientId: clientId, at: at) != nil else { throw SyncError(Self.tooMany) }
        defer { claimed.remove(clientId) }
        if session != nil, restored.isOpen {
            claimed.insert(clientId)
            do {
                _ = try await ask(.send(.init(clientId: clientId, slot: slot, text: text)))
                drop(clientId)
                await outboxKept()
                return true
            } catch {
                // The phone was unpaired meanwhile: it was for that Mac, and is let go with the rest.
                guard era == self.era else { throw error }
                if delivered.contains(clientId) { return true }
                guard has("sendline"), lostWithLink(error) else {
                    park(outbox.first { $0.clientId == clientId } ?? unsentHeld(slot, text, clientId, at: at), why: words(error))
                    await outboxKept()
                    throw error
                }
            }
        }
        apply(.held(slot: slot, clientId: clientId, text: text, at: at))
        guard await outboxKept() else { throw SyncError(Self.notKept) }
        return false
    }

    /// Allows or denies a prompt (a question's answers with it, question by question in the order asked); throws why not (it was
    /// answered already…).
    public func answer(_ slot: String, requestId: String, allow: Bool, answers: [(String, String)]? = nil, message: String? = nil) async throws {
        defer { Task { await self.refreshWaiting() } }
        let byQuestion = answers.map { Dictionary($0, uniquingKeysWith: { _, last in last }) }
        _ = try await ask(.answer(.init(allow: allow, answers: byQuestion, message: message, requestId: requestId, slot: slot)))
        if allow, let answers {
            let text = answers.map(\.1).filter { !$0.isEmpty }.joined(separator: ", ")
            if !text.isEmpty { apply(.answeredWith(slot: slot, requestId: requestId, text: text)) }
        }
    }

    public func interrupt(_ slot: String) async throws {
        _ = try await ask(.interrupt(.init(slot: slot)))
    }

    public func wake(_ slot: String) async throws {
        _ = try await ask(.wake(.init(slot: slot)))
    }

    /// Wakes a chat and waits until the Mac lists it as awake. False when it hasn't been by `wait`: its agent didn't start.
    public func wakeUp(_ slot: String, wait: Duration) async throws -> Bool {
        let asleep = { self.state.chats.first { $0.slot == slot }?.status == .asleep }
        guard asleep() else { return true }
        try await wake(slot)
        let end = ContinuousClock.now + wait
        while asleep() {
            guard ContinuousClock.now < end else { return false }
            try await Task.sleep(for: .milliseconds(100))
        }
        return true
    }

    /// The projects a chat may be started in from this phone (those the user already works in on the Mac).
    public func projects() async throws -> [RemoteProject] {
        try await ask(.projects, as: [RemoteProject].self)
    }

    /// What Claude suggests doing next (drafts, from the recent chats). Kept here for a few minutes too: coming back to Home doesn't
    /// ask again. `refresh` asks the Mac for new ones.
    public func suggest(refresh: Bool = false) async throws -> Suggestions {
        if let kept = suggested, !refresh, now() - kept.at < Self.suggestionsKeptMs { return kept.value }
        // Whatever the Mac sends is checked before it is kept or shown.
        guard let value = try await askLoose(.suggest(.init(refresh: refresh)), as: Suggestions.self) else {
            throw SyncError("Claude's suggestions didn't come through.")
        }
        suggested = (now(), value)
        return value
    }

    /// What Claude would do next in one chat (Cruise). Nothing is kept here: the Mac knows whether the chat has moved on.
    public func cruise(_ slot: String, refresh: Bool = false) async throws -> Suggestions {
        try need("cruise", "This Mac can't suggest a next step yet. Update Lantern on it.")
        guard let value = try await askLoose(.cruise(.init(refresh: refresh, slot: slot)), as: Suggestions.self) else {
            throw SyncError("Claude's next step didn't come through.")
        }
        return value
    }

    // MARK: Pictures sent

    /// Once what was asked of the kept pictures is done.
    public func picturesKept() async {
        await photoWork?.value
    }

    private func onPhotos(_ work: @escaping @MainActor () async -> Void) {
        let before = photoWork
        photoWork = Task {
            await before?.value
            await work()
        }
    }

    private func readPhotos() {
        guard !photosRead else { return }
        let era = era
        onPhotos {
            guard !self.photosRead, let kept = await self.photoStore.load(), era == self.era else { return }
            self.photosRead = true
            // What was sent meanwhile stays as it is.
            self.sentPhotos = kept.filter { k in !self.sentPhotos.contains { $0.clientId == k.clientId } } + self.sentPhotos
            self.showPhotos()
        }
    }

    /// Puts what is kept on the messages of every chat.
    private func showPhotos() {
        var next = state
        placePhotos(&next, all: true)
        if next != state {
            state = next
            revision += 1
            onChange?()
        }
    }

    /// Keeps a copy of a message’s pictures, to put back on it when the Mac tells of it again (it keeps none for the phone).
    private func keepPhotos(_ clientId: String, slot: String, text: String, images: [PickedImage]) {
        let pictures = images.compactMap { Data(base64Encoded: $0.data) }
        guard pictures.count == images.count else { return }
        writePhotos(newRecord(clientId, slot: slot, text: text, count: pictures.count), pictures, shownAfter: false)
    }

    private func newRecord(_ clientId: String, slot: String, text: String, count: Int) -> SentPhotos {
        SentPhotos(clientId: clientId, slot: slot, epoch: state.epoch, session: state.chats.first { $0.slot == slot }?.session,
                   text: text, sentAt: now(), files: (0 ..< count).map { _ in "\(UUID().uuidString).jpg" })
    }

    /// Has a message's pictures written; those that went to make room (or these, which couldn't be) come off their messages.
    /// `shownAfter`: they are on no message yet, and go on it once they are written.
    private func writePhotos(_ record: SentPhotos, _ pictures: [Data], shownAfter: Bool) {
        sentPhotos.removeAll { $0.clientId == record.clientId }
        if !shownAfter { sentPhotos.append(record) }
        let era = era
        onPhotos {
            guard era == self.era else { return }
            let gone = await self.photoStore.keep(record, pictures: pictures)
            guard era == self.era else { return }
            // Those that went to make room; or this one, which couldn’t be kept.
            self.letGo(gone ?? [record.clientId])
            if shownAfter, gone != nil {
                self.sentPhotos.append(record)
                self.showPhotos()
            }
        }
    }

    /// The most pictures one message is asked for (the Mac gives no more).
    private static let picturesMost = 16
    /// How many times over (two asks each) the Mac may answer that it hasn't a message's pictures before it isn't asked again.
    private static let denialsMost = 3

    /// How one go at a message's pictures went: nothing left to ask, the Mac answered no, or it couldn't be reached.
    private enum Asked { case done, denied, unreached }

    /// What to draw where a message's pictures go (nil: the count says it).
    public func photoTiles(_ u: UserItem) -> [PhotoTile]? {
        u.photoTiles(canFetch: canFetch(u), notHad: u.record.flatMap { picturesNotHad[$0] } ?? [])
    }

    /// Before any Mac has answered they are taken to be on their way: their room is there from the start, not made later.
    private func canFetch(_ u: UserItem) -> Bool {
        (!macHasAnswered || has("messagepictures")) && u.record != nil && (1 ... Self.picturesMost).contains(u.images)
    }

    private var macHasAnswered: Bool {
        #if DEBUG
            if pretended != nil { return true }
        #endif
        return session != nil
    }

    /// Whether the chat is in a turn (running, or waiting on a prompt): what was sent in it may not be written down yet.
    private func midTurn(_ slot: String) -> Bool {
        let status = state.chats.first { $0.slot == slot }?.status
        return status == .working || status == .needsYou
    }

    /// The pictures still to ask for.
    private func wanted(_ u: UserItem) -> [Int] {
        let notHad = u.record.flatMap { picturesNotHad[$0] } ?? []
        return u.picturesWanted.filter { !notHad.contains($0) }
    }

    /// Asks the Mac for the pictures of a message that aren't here (one sent from the Mac, or from before they were kept), and
    /// keeps each as it comes: what is on this phone is used first.
    public func loadPictures(_ slot: String, itemId: String) async {
        guard case let .user(u)? = state.views[slot]?.items.first(where: { $0.kind == .user && $0.id == itemId }), let record = u.record,
              refusedPictures[record] == nil, canFetch(u), !wanted(u).isEmpty else { return }
        // No Mac to ask yet, and the row asks only once: asked when one answers (see onSession).
        guard session != nil else { return refusedPictures[record] = slot }
        await fetchPictures(slot, record).value
    }

    /// Once the pictures being asked of the Mac have come, or not (tests).
    public func picturesAsked() async {
        while let fetch = fetches.values.first { await fetch.value }
        await picturesKept()
    }

    private func askRefusedPictures(_ slot: String?) {
        for (record, chat) in refusedPictures where slot == nil || chat == slot {
            refusedPictures[record] = nil
            fetchPictures(chat, record)
        }
    }

    /// Asked, and once more shortly: the Mac may not have written the message down yet, or be busy with something else.
    @discardableResult
    private func fetchPictures(_ slot: String, _ record: String) -> Task<Void, Never> {
        if let going = fetches[record] { return going }
        let era = era
        let fetch = Task {
            var asked = Asked.unreached
            let wasMidTurn = midTurn(slot)
            for attempt in 0 ..< 2 {
                if attempt > 0 { try? await Task.sleep(for: retryAfterFor) }
                let before = fetchWork
                let work = Task {
                    await before?.value
                    return await self.askPictures(slot, record)
                }
                // The next one waits for this one.
                fetchWork = Task { _ = await work.value }
                asked = await work.value
                if asked == .done { break }
            }
            guard era == self.era else { return }
            fetches[record] = nil
            switch asked {
            case .done: break
            case .unreached: refusedPictures[record] = slot
            case .denied:
                // An error may pass: given up on for this run only. One given mid-turn says nothing yet, and isn't counted.
                if wasMidTurn || midTurn(slot) {
                    refusedPictures[record] = slot
                    break
                }
                picturesDenied[record, default: 0] += 1
                if picturesDenied[record, default: 0] < Self.denialsMost {
                    refusedPictures[record] = slot
                } else {
                    picturesNotHad[record] = Set(0 ..< Self.picturesMost)
                }
            }
        }
        fetches[record] = fetch
        return fetch
    }

    /// One go at a message's pictures. Each answer is kept as it comes: a picture, or that the Mac no longer has it.
    private func askPictures(_ slot: String, _ record: String) async -> Asked {
        retryRestore()
        await picturesKept()
        guard let u = message(slot, record), canFetch(u) else { return .done }
        let era = era
        for index in wanted(u) {
            let answer: JSONValue?
            do {
                answer = try await ask(.messagePicture(.init(count: u.images, index: index, record: record, slot: slot)), within: Session.uploadWait)
            } catch {
                if case .mac = error as? LinkError { return .denied }
                return .unreached
            }
            // The phone was unpaired meanwhile: they were that Mac's.
            guard era == self.era else { return .done }
            var written = false
            if answer == nil || answer == .null {
                written = await keepAnswer(slot, u, index, nil)
            } else if let image = try? JSONDecoder().decode(RemoteImage.self, from: JSONEncoder().encode(answer)),
                      let data = Data(base64Encoded: image.data) {
                written = await keepAnswer(slot, u, index, data)
            }
            // Not a picture as sent, or one that couldn't be written (a full disk, bytes that are no picture).
            if era == self.era, !written { picturesNotHad[record, default: []].insert(index) }
        }
        return .done
    }

    /// The message a chat has by the Mac's name for it.
    private func message(_ slot: String, _ record: String) -> UserItem? {
        state.views[slot]?.items.lazy.compactMap { if case let .user(u) = $0, u.record == record { u } else { nil } }.first
    }

    /// Writes down one more answer for a message's pictures (nil: that one is gone) and shows it. Whether it was written.
    private func keepAnswer(_ slot: String, _ u: UserItem, _ index: Int, _ picture: Data?) async -> Bool {
        guard let record = u.record else { return false }
        let era = era
        let before = photoWork
        let work = Task {
            await before?.value
            guard era == self.era else { return false }
            var kept = self.sentPhotos.first { $0.clientId == "record:\(record)" } ?? self.newRecord("record:\(record)", slot: slot, text: u.text, count: 0)
            kept.record = record
            var places = kept.places ?? Array(0 ..< kept.files.count)
            guard !places.contains(index), kept.gone?.contains(index) != true else { return true }
            var pictures: [Data?] = kept.files.map { _ in nil }
            if let picture {
                let at = places.firstIndex { $0 > index } ?? places.count
                places.insert(index, at: at)
                kept.files.insert("\(UUID().uuidString).jpg", at: at)
                pictures.insert(picture, at: at)
            } else {
                kept.gone = (kept.gone ?? []) + [index]
            }
            kept.places = places == Array(0 ..< u.images) ? nil : places
            guard let lost = await self.photoStore.keep(kept, pictures: pictures), era == self.era else { return false }
            self.sentPhotos.removeAll { $0.clientId == kept.clientId }
            self.sentPhotos.append(kept)
            self.letGo(lost)
            self.showPhotos()
            return true
        }
        photoWork = Task { _ = await work.value }
        return await work.value
    }

    /// Messages whose pictures were let go to make room (or couldn't be kept). One the Mac names isn't asked for again while
    /// the app runs: fetching it would let another go.
    private func letGo(_ clientIds: [String]) {
        let lost = Set(clientIds)
        let records = sentPhotos.filter { lost.contains($0.clientId) }
        sentPhotos.removeAll { lost.contains($0.clientId) }
        for record in records.compactMap(\.record) { picturesNotHad[record] = Set(0 ..< Self.picturesMost) }
        takeOff(records)
    }

    /// Pictures whose files are gone come off their messages, which say how many there were again (not blank squares).
    private func takeOff(_ records: [SentPhotos]) {
        let gone = Set(records.flatMap(\.files).map(photoStore.uri))
        guard !gone.isEmpty else { return }
        var next = state
        for (slot, view) in next.views {
            var shown = view
            shown.items = view.items.map { item in
                guard case var .user(u) = item, u.thumbs.contains(where: gone.contains) else { return item }
                (u.thumbs, u.places, u.gone) = ([], nil, nil)
                return .user(u)
            }
            shown.photos = view.photos?.filter { !$0.value.contains(where: gone.contains) }
            if shown != view { next.views[slot] = shown }
        }
        if next != state {
            state = next
            revision += 1
            onChange?()
        }
    }

    /// The Mac took a message: what could be it, should the Mac never tell of it, is dated no later than around now.
    private func tookPhotos(_ clientId: String) {
        guard let i = sentPhotos.firstIndex(where: { $0.clientId == clientId }) else { return }
        sentPhotos[i].tookAt = now()
        let record = sentPhotos[i]
        onPhotos { await self.photoStore.learn([record]) }
    }

    private func dropPhotos(_ clientId: String) {
        sentPhotos.removeAll { $0.clientId == clientId }
        onPhotos { await self.photoStore.drop(clientId) }
    }

    /// Puts kept pictures back on the messages of the chats that changed (all of them, when the list of chats did).
    private func placePhotos(_ next: inout SyncState, all: Bool = false) {
        guard !sentPhotos.isEmpty else { return }
        let before = sentPhotos
        let listed = all || next.chats != state.chats
        for (slot, view) in next.views where listed || view != state.views[slot] {
            var shown = view
            putBackPhotos(&sentPhotos, in: &shown, slot: slot, epoch: next.epoch, session: next.chats.first { $0.slot == slot }?.session, uri: photoStore.uri)
            if shown != view { next.views[slot] = shown }
        }
        let learned = sentPhotos.filter { !before.contains($0) }
        if !learned.isEmpty { onPhotos { await self.photoStore.learn(learned) } }
    }

    // MARK: New chats

    /// Starts a chat in a project with a first message. It is kept here (see ChatStart): it shows at once, starting, and stays until
    /// its chat is in the Mac's list, or says why the Mac didn't make it, with Try again. A Mac that takes a named start is asked for
    /// the chat by the start's id with no message, and the first message then goes into the chat as any message does; an older Mac
    /// takes the message with the chat.
    public func startChat(id: String, project: String, projectName: String, text: String, choice: NewChatChoice = .init(), images: [PickedImage] = []) {
        let at = now()
        let kept = KeptStart(id: id, project: project, projectName: projectName, at: at, text: text, choice: choice, images: images, clientId: newId())
        starting[id] = kept
        // Its chat has no name yet: it is learned when the Mac tells of the message.
        if !images.isEmpty { keepPhotos(kept.clientId, slot: "", text: text, images: images) }
        apply(.startAdded(ChatStart(id: id, project: project, projectName: projectName, text: text, thumbs: images.map(\.uri), at: at)))
        keep()
        Task { await self.makeStart(kept) }
    }

    /// A start kept when the app last closed, shown again: one never asked of the Mac, or asked of the run it will reach, goes on by
    /// itself at the next connection (see onSession); one whose photos weren't kept says so first.
    private func restoreStart(_ held: HeldStart) {
        let kept = KeptStart(id: held.id, project: held.project, projectName: held.projectName, at: held.at, text: held.text, choice: held.choice,
                             images: [], clientId: held.clientId)
        kept.queued = held.queued
        kept.asked = held.asked
        kept.askedOf = held.askedOf
        kept.imageCount = held.images
        starting[held.id] = kept
        apply(.startAdded(ChatStart(id: held.id, project: held.project, projectName: held.projectName, text: held.text, at: held.at)))
        for q in held.queued { apply(.startQueued(id: held.id, text: q)) }
        if held.images > 0 {
            apply(.startFailed(id: held.id, problem: Self.startPhotosLost))
        } else {
            kept.linkLost = true
            // Connected already (read back late): it goes on, or says why not, now rather than at the next connection.
            if session != nil { resumeStart(kept) }
        }
    }

    /// A start whose ask was lost (with the link, or the app closing), now that a connection is up: asked again by the same id, or,
    /// when the Mac may have made it already and asking again could make a second, the user decides.
    private func resumeStart(_ kept: KeptStart) {
        if kept.asked {
            // An older Mac can't tell a start asked twice.
            if !has("newchatstart") {
                kept.linkLost = false
                apply(.startFailed(id: kept.id, problem: Self.startMaybe))
                return
            }
            // Asked of a run the Mac has since left: it may have made it, and this run doesn't know the start.
            if let of = kept.askedOf, of != state.epoch {
                kept.linkLost = false
                apply(.startFailed(id: kept.id, problem: Self.startUnsure))
                return
            }
        }
        retryStart(kept.id)
    }

    /// Try again, for a start the Mac didn't make: asked by the same id, so a chat it made after all is the one opened.
    public func retryStart(_ id: String) {
        guard let kept = starting[id], !kept.going, kept.slot == nil else { return }
        kept.linkLost = false
        apply(.startAgain(id: id))
        Task { await self.makeStart(kept) }
    }

    /// A message sent from a start's page: it goes after the first message, once the chat is there (at once, if it is).
    public func queueStart(_ id: String, _ text: String) {
        guard let kept = starting[id] else { return }
        if let slot = kept.slot {
            Task { await self.send(slot, text) }
            return
        }
        kept.queued.append(text)
        apply(.startQueued(id: id, text: text))
        keep()
    }

    /// A start let go (Edit message, or Discard): what it had is the caller's.
    public func dropStart(_ id: String) {
        if let kept = starting[id], kept.slot == nil { dropPhotos(kept.clientId) }
        starting[id] = nil
        apply(.startGone(id: id))
        keep()
    }

    /// What a start had: its words, and what was sent from its page after them.
    public func startText(_ id: String) -> String? {
        starting[id].map { ([$0.text] + $0.queued).joined(separator: "\n\n") }
    }

    private func makeStart(_ kept: KeptStart) async {
        let era = era
        kept.going = true
        let named = has("newchatstart")
        // Kept as asked of this run before it is asked: the app closing meanwhile doesn't ask another run (which might make a second).
        if session != nil {
            kept.asked = true
            kept.askedOf = state.epoch
            keep()
        }
        let slot: String
        do {
            let images = kept.images, choice = kept.choice
            if !images.isEmpty, !named, !has("newchatimages") { throw SyncError("This Mac can't take photos with a new chat yet. Update Lantern on it.") }
            if choice.model != nil || choice.effort != nil, !has("newchatmodel") { throw SyncError("This Mac can't start a chat on a model you pick yet. Update Lantern on it.") }
            if choice.account != nil, !has("accounts") { throw SyncError("This Mac can't start a chat on another Claude account yet. Update Lantern on it.") }
            // Only what was chosen is sent: nothing is sent empty.
            let request = Request.newChat(.init(
                account: choice.account, effort: choice.effort,
                images: !named && !images.isEmpty ? images.map(\.remote) : nil,
                model: choice.model, permissions: choice.permissions, preset: choice.preset, project: kept.project,
                provider: choice.provider, startId: named ? kept.id : nil, text: named ? "" : kept.text, workflow: choice.workflow
            ))
            slot = try await ask(request, as: StartedChat.self, within: !named && !images.isEmpty ? Session.uploadWait : Self.newChatWait).slot
        } catch {
            kept.going = false
            guard era == self.era else { return }
            // Lost with the link, not refused: a Mac that names starts made it (or is making it), so it is asked again by the same id
            // once the next connection is up, and has its chat, never a second one.
            kept.linkLost = named && lostWithLink(error)
            // Let go meanwhile: nothing is left to say it on.
            if starting[kept.id] === kept {
                let why = words(error)
                apply(.startFailed(id: kept.id, problem: why.isEmpty ? "Your Mac didn't start the chat." : why))
            }
            return
        }
        kept.going = false
        // The phone was unpaired meanwhile: the chat is that Mac's, and nothing of it is kept.
        guard era == self.era else { return }
        kept.slot = slot
        let queued = kept.queued
        kept.queued = []
        keep()
        apply(.startMade(id: kept.id, slot: slot))
        // An older Mac took the first message with the chat, and tells of it once the chat's agent has it: it shows going until then.
        apply(.sending(slot: slot, clientId: kept.clientId, text: kept.text, at: now(), thumbs: kept.images.map(\.uri), opening: !named))
        // The first message, and then what was sent from its page, show now in that order, and go one after another; what is sent
        // in the chat meanwhile waits for them all. One that didn't go holds back the rest, which say so.
        let rest = queued.map { (text: $0, clientId: newId()) }
        for r in rest { apply(.sending(slot: slot, clientId: r.clientId, text: r.text, at: now())) }
        // Kept until they went, like any message: lost with the link (or the app closing), they go again once the Mac is back.
        if named {
            enqueue(slot, kept.text, clientId: kept.clientId, at: now(), images: kept.images.count)
            if !kept.images.isEmpty { photos[kept.clientId] = kept.images }
            waits[kept.clientId] = Self.firstSendWait
            claimed.insert(kept.clientId)
        }
        for r in rest {
            enqueue(slot, r.text, clientId: r.clientId, at: now())
            claimed.insert(r.clientId)
        }
        let chain = Task {
            var last: Delivery = named ? await self.deliver(slot, kept.text, kept.images, kept.clientId, Self.firstSendWait) : .went
            self.claimed.remove(kept.clientId)
            for r in rest {
                guard era == self.era else { break }
                switch last {
                case .went:
                    last = await self.deliver(slot, r.text, [], r.clientId, nil)
                case .waits:
                    // The one before it waits for the Mac: this goes after it, then.
                    self.apply(.held(slot: slot, clientId: r.clientId, text: r.text, at: self.now()))
                case .refused:
                    // Kept, like the one before it: it says so in the chat, and is under Not sent should the app close.
                    let why = "Not sent: the message before it didn't go."
                    self.park(self.outbox.first { $0.clientId == r.clientId } ?? self.unsentHeld(slot, r.text, r.clientId, at: self.now()), why: why)
                    self.apply(.sendFailed(slot: slot, clientId: r.clientId, error: why))
                }
                self.claimed.remove(r.clientId)
            }
        }
        firstGoing[slot] = chain
        await chain.value
        guard era == self.era else { return }
        if firstGoing[slot] == chain { firstGoing[slot] = nil }
        // Its chat is the start now (it is shown as that chat once the Mac lists it).
        starting[kept.id] = nil
        keep()
    }

    // MARK: A chat's settings

    /// What may be chosen for a chat: whether Auto is allowed, the presets, where it may run. Nil for a Mac that can't say. Only
    /// what is well formed is kept: a phone never offers more than the Mac said.
    public func controls() async throws -> Controls? {
        guard hasControls else { return nil }
        let raw = try await ask(.controls) ?? .null
        guard case let .bool(allowAuto) = raw["allow_auto"], case let .array(presets) = raw["presets"] else {
            throw SyncError("What you can choose didn't come through.")
        }
        let presetList = presets.compactMap { p -> RemotePreset? in
            guard case let .string(id) = p["id"], case let .string(name) = p["name"] else { return nil }
            return RemotePreset(id: id, name: name, summary: p["summary"].string ?? "")
        }
        let providers = raw["providers"].list.compactMap { p -> RemoteProvider? in
            guard let id = p["id"].nonEmpty, let name = p["name"].nonEmpty else { return nil }
            return RemoteProvider(auto: p["auto"] == .bool(true), id: id, name: name, presets: p["presets"] == .bool(true))
        }
        let models = raw["models"].list.compactMap { m -> RemoteModels? in
            guard let provider = m["provider"].nonEmpty, case let .array(list) = m["models"] else { return nil }
            let kept = list.compactMap { x -> RemoteModel? in
                guard let value = x["value"].nonEmpty else { return nil }
                return RemoteModel(effortLevels: x["effort_levels"].list.compactMap(\.nonEmpty), name: x["name"].nonEmpty ?? value, value: value)
            }
            return RemoteModels(models: kept, provider: provider)
        }
        var accounts: [RemoteAccount] = []
        for a in raw["accounts"].list {
            if let id = a["id"].nonEmpty, let name = a["name"].nonEmpty, !accounts.contains(where: { $0.id == id }) { accounts.append(.init(id: id, name: name)) }
        }
        var runs: [RemoteProjectRun] = []
        for r in raw["runs"].list {
            guard let provider = r["provider"].nonEmpty else { continue }
            let folder: String?
            switch r["folder"] {
            case .null?: folder = nil
            case let .string(f)? where !f.isEmpty: folder = f
            default: continue
            }
            if runs.contains(where: { $0.folder == folder }) { continue }
            runs.append(.init(effort: r["effort"].nonEmpty, folder: folder, model: r["model"].nonEmpty, provider: provider))
        }
        return Controls(accounts: accounts.isEmpty ? nil : accounts, allowAuto: allowAuto, models: models, presets: presetList, providers: providers, runs: runs.isEmpty ? nil : runs)
    }

    /// `when` as it is sent: only to a Mac that knows it (an older one would refuse the chat as busy anyway).
    private func when(_ w: RemoteWhen?) -> RemoteWhen? {
        has("switchbusy") ? w : nil
    }

    public func conversationSettings(_ slot: String, change: JSONValue? = nil, when w: RemoteWhen? = nil) async throws -> ConversationConfiguration {
        try need("conversation", "Update Lantern on your Mac to change providers.")
        return try await ask(.conversationSettings(.init(change: change, slot: slot, when: when(w))), as: ConversationConfiguration.self)
    }

    public func conversationAction(_ slot: String, _ action: String) async throws {
        guard has("conversation") else { return await send(slot, "/\(action)") }
        _ = try await ask(.conversationAction(.init(action: action, slot: slot)))
    }

    /// Continue for a chat paused after its cap of automatic turns: the Mac counts again, and its threads' notes that waited go
    /// to it, once and in order. Only for a Mac that lists "autoturns".
    public func continueAutoTurns(_ slot: String) async throws {
        try need("autoturns", "This Mac can't continue a paused chat from here yet. Update Lantern on it.")
        _ = try await ask(.continueAutoTurns(.init(slot: slot)))
    }

    /// Moves a chat to one of controls()' accounts (nil: the default login). Only for a Mac that lists "accounts".
    public func setAccount(_ slot: String, _ account: String?) async throws {
        try need("accounts", "This Mac can't move a chat to another account yet. Update Lantern on it.")
        _ = try await ask(.setAccount(.init(account: account, slot: slot)))
    }

    public func setPermissions(_ slot: String, _ permissions: RemotePermissions, when w: RemoteWhen? = nil) async throws {
        _ = try await ask(.setPermissions(.init(permissions: permissions, slot: slot, when: when(w))))
    }

    public func setWorkflow(_ slot: String, _ workflow: RemoteWorkflow, when w: RemoteWhen? = nil) async throws {
        _ = try await ask(.setWorkflow(.init(slot: slot, when: when(w), workflow: workflow)))
    }

    public func setPreset(_ slot: String, _ preset: String, when w: RemoteWhen? = nil) async throws {
        _ = try await ask(.setPreset(.init(preset: preset, slot: slot, when: when(w))))
    }

    /// Closes a chat on the Mac; a team's Lead or agent with `agreed` (what closeCheck said would be thrown away).
    /// `thread`: the lasting id of the thread that was shown; the Mac refuses when another one has the slot by now.
    public func close(_ slot: String, thread: String? = nil, agreed: [String: RemoteAgreed]? = nil) async throws {
        _ = try await ask(.close(.init(agreed: agreed, slot: slot, thread: thread)))
    }

    public func closeCheck(_ slot: String, thread: String? = nil) async throws -> RemoteCloseCheck {
        try await ask(.closeCheck(.init(slot: slot, thread: thread)), as: RemoteCloseCheck.self)
    }

    public func rename(_ slot: String, _ title: String) async throws {
        _ = try await ask(.rename(.init(slot: slot, title: title)))
    }

    // MARK: Highlights

    /// The chats whose highlights page this phone has opened. The Mac is told, so that Claude writes their cards.
    public var highlighted: Set<String> = [] {
        didSet { for slot in highlighted.subtracting(oldValue) { tellHighlights(slot) } }
    }

    /// The chats of a list just come that may have a claude starting which was not told: listed for the first time (all of them,
    /// in the first list of a new run of the Mac) or woken. Read before the list goes into the state.
    private func mayHaveStarted(_ chats: [RemoteChat]) -> [String] {
        let listed = state.chatsEpoch == state.epoch ? state.chats : []
        let asleep = Dictionary(listed.map { ($0.slot, $0.status == .asleep) }, uniquingKeysWith: { first, _ in first })
        return chats.filter { chat in asleep[chat.slot].map { $0 && chat.status != .asleep } ?? true }.map(\.slot)
    }

    /// Tells the Mac that `slot` wants cards: when its page is first opened, and after that each time the chat is followed (again
    /// too, and on each beat that asks after it), listed for the first time or woken, for the Mac forgets when it starts again,
    /// and may not have listed the chat yet the first time. Never a Mac that doesn't list "highlights" (an older one ends the connection at a
    /// request it doesn't know): that one is asked once it has them.
    private func tellHighlights(_ slot: String) {
        guard has("highlights"), highlighted.contains(slot) else { return }
        Task { _ = try? await self.ask(.setHighlights(.init(on: true, slot: slot)), as: JSONValue.self) }
    }

    // MARK: Coordinators

    /// Whether the Mac has project coordinators (suggested threads, resolved threads, Start a coordinator).
    public var hasCoordinator: Bool { has("coordinator") }

    /// Makes a chat of the project in `folder` its coordinator; the Mac takes the project's open chats under it as threads.
    public func startCoordinator(_ folder: String) async throws {
        try need("coordinator", "Update Lantern on your Mac to start a coordinator.")
        _ = try await ask(.startCoordinator(.init(folder: folder)))
    }

    /// Starts the thread the coordinator `slot` suggested; the new thread's slot.
    @discardableResult
    public func startSuggested(_ slot: String, _ id: String) async throws -> String? {
        try need("coordinator", "Update Lantern on your Mac to start suggested threads.")
        guard case let .string(thread)? = try await ask(.startSuggestedThread(.init(id: id, slot: slot))) else { return nil }
        return thread
    }

    public func dismissSuggested(_ slot: String, _ id: String) async throws {
        try need("coordinator", "Update Lantern on your Mac to dismiss suggested threads.")
        _ = try await ask(.dismissSuggestedThread(.init(id: id, slot: slot)))
    }

    /// Marks a thread done (it folds away), or open again. The Mac says yes before its own list has it, so the phone's list has it from
    /// the yes on, and keeps it past a list that was on its way.
    public func resolveThread(_ slot: String, resolved: Bool) async throws {
        try need("coordinator", "Update Lantern on your Mac to resolve threads.")
        _ = try await ask(.resolveThread(.init(resolved: resolved, slot: slot)))
        markCount += 1
        let mark = markCount
        marked[slot] = MarkedThread(resolved: resolved, mark: mark)
        apply(.threadResolved(slot: slot, resolved: resolved))
        flush()
        Task { [weak self, markStandsFor] in
            try? await Task.sleep(for: markStandsFor)
            self?.letGoOfMark(slot, mark)
        }
    }

    /// A thread the Mac agreed to mark, until its list says the same.
    private struct MarkedThread {
        let resolved: Bool
        let mark: Int
        /// The Mac's list has come since, and said otherwise.
        var denied = false
    }

    /// The Mac's list with what it agreed to a moment ago already in it.
    private func withMarks(_ chats: [RemoteChat]) -> [RemoteChat] {
        guard !marked.isEmpty else { return chats }
        return chats.map { c in
            guard let m = marked[c.slot] else { return c }
            if (c.resolved == true) == m.resolved {
                marked[c.slot] = nil
                return c
            }
            marked[c.slot]?.denied = true
            var shown = c
            shown.resolved = m.resolved
            return shown
        }
    }

    /// The Mac has had its time: if its list still said otherwise, the list is right.
    private func letGoOfMark(_ slot: String, _ mark: Int) {
        guard let m = marked[slot], m.mark == mark else { return }
        marked[slot] = nil
        if m.denied { apply(.threadResolved(slot: slot, resolved: !m.resolved)) }
    }

    /// Whether the Mac lets a coordinator answer its threads' harmless requests, with a switch the phone can turn.
    public var hasAnswerApprovals: Bool { has("answerapprovals") }

    /// Turns the coordinator `slot`'s "Let it answer its threads' approvals" on or off. It works only while the chat's Permissions are Auto.
    public func setAnswerApprovals(_ slot: String, on: Bool) async throws {
        try need("answerapprovals", "Update Lantern on your Mac to change this.")
        _ = try await ask(.setAnswerApprovals(.init(on: on, slot: slot)))
    }

    // MARK: Thread story and the Ready to merge sheet

    /// Whether the Mac sends a thread's progress, story and merge sheet.
    public var hasThreadExperience: Bool { has("threadexperience") }

    /// Whether the Mac checks a merge sent from here (the proposal it was for, and "merge anyway?"): without it the Merge button stays hidden.
    public var hasMergeConfirm: Bool { has("mergeconfirm") }

    /// A thread's story: its goal, steps, test counts, pictures and (when its merge is proposed) what the merge sheet shows.
    public func threadStory(_ slot: String) async throws -> RemoteThreadStory {
        try need("threadexperience", "Update Lantern on your Mac to see a thread's story.")
        return try await ask(.threadStory(.init(slot: slot)), as: RemoteThreadStory.self)
    }

    /// One picture of a thread's story, by the id the story gave it.
    public func threadPicture(_ slot: String, id: String) async throws -> RemoteImage {
        try need("threadexperience", "Update Lantern on your Mac to see a thread's pictures.")
        return try await ask(.threadPicture(.init(id: id, slot: slot)), as: RemoteImage.self)
    }

    /// Approves the merge the thread's coordinator proposed: the Mac merges it as its own Merge button does, for the proposal `token`
    /// names (the one the user saw), and over tests that are running or failed only when `confirmed` says the user chose to.
    public func approveThreadMerge(_ slot: String, token: String, confirmed: Bool) async throws {
        try need("threadexperience", "Update Lantern on your Mac to merge from here.")
        try need("mergeconfirm", "Update Lantern on your Mac to merge from here.")
        _ = try await ask(.approveThreadMerge(.init(confirmed: confirmed, slot: slot, token: token)))
    }

    // MARK: Shape it live

    /// Whether the Mac shows Claude's version and knob cards to this phone (and serves their pictures).
    public var hasShapeItLive: Bool { has("shapeitlive") }

    /// One picture (a JPEG) of the Variations card `requestId` is waiting on, by its place in the card.
    public func variationImage(_ slot: String, requestId: String, index: Int) async throws -> RemoteImage {
        try need("shapeitlive", "Update Lantern on your Mac to see this.")
        return try await ask(.permissionImage(.init(index: index, requestId: requestId, slot: slot)), as: RemoteImage.self)
    }

    /// Answers a Variations card with its choice (Shape.swift's JSON). The Mac reads it as the card's own answer, never as an Allow.
    /// `words` is what the card says once answered ("You picked Bar").
    public func answerCard(_ slot: String, requestId: String, message: String, words: String) async throws {
        try need("shapeitlive", "Update Lantern on your Mac to see this.")
        defer { Task { await self.refreshWaiting() } }
        _ = try await ask(.answer(.init(allow: true, answers: nil, message: message, requestId: requestId, slot: slot)))
        apply(.answeredWith(slot: slot, requestId: requestId, text: words))
    }

    /// Turns one knob of the Knobs card `requestId` is waiting on, in the running app. What the app has now (it clamps to its own range).
    public func tweakSet(_ slot: String, requestId: String, id: String, value: Double) async throws -> Double {
        try need("shapeitlive", "Update Lantern on your Mac to see this.")
        return try await ask(.tweakSet(.init(id: id, requestId: requestId, slot: slot, value: value)), as: RemoteKnobValue.self).value
    }

    /// Plays the Knobs card's animation again in the running app.
    public func tweakReplay(_ slot: String, requestId: String) async throws {
        try need("shapeitlive", "Update Lantern on your Mac to see this.")
        _ = try await ask(.tweakReplay(.init(requestId: requestId, slot: slot)))
    }

    /// What the running app looks like, for a Knobs card that says it can show it: one picture of its screen, or with `replay` the
    /// animation played again, as a video (with the picture it ends on as the one frame) or, from an app or a Mac that can't
    /// record one, as pictures in order, each with how far into the replay it was taken. A frame's `data` is a JPEG in base64.
    public func tweakPreview(_ slot: String, requestId: String, replay: Bool) async throws -> RemoteTweakPreview {
        try need("shapeitlive", "Update Lantern on your Mac to see this.")
        return try await ask(.tweakPreview(.init(replay: replay, requestId: requestId, slot: slot)), as: RemoteTweakPreview.self, within: replay ? Self.replayWait : nil)
    }

    // MARK: Terminal

    /// Runs a command typed after "!" on the Mac, in the chat's folder; the id it was given. Its card fills in as events come.
    public func shellRun(_ slot: String, _ command: String) async throws -> String {
        let id = "ph-\(String(now(), radix: 36))\(String(Int.random(in: 1 ... 1_000_000), radix: 36))"
        _ = try await ask(.shell(.init(command: command, id: id, slot: slot)))
        return id
    }

    /// Answers a running command. The Mac adds Enter itself and refuses a reply with a line break in it, so none is sent.
    public func shellInput(_ slot: String, id: String, _ text: String) async throws {
        _ = try await ask(.shellInput(.init(id: id, slot: slot, text: text.filter { !$0.isNewline })))
    }

    public func shellStop(_ slot: String, id: String) async throws {
        _ = try await ask(.shellStop(.init(id: id, slot: slot)))
    }

    // MARK: Changes and files

    public func diff(_ slot: String, path: String, scope: RemoteChangeScope? = nil) async throws -> String {
        try await ask(.diff(.init(path: path, scope: scope == .chat ? nil : scope, slot: slot)), as: String.self)
    }

    public func changes(_ slot: String, scope: RemoteChangeScope) async throws -> RemoteChanges {
        guard let c = try await askLoose(.changes(.init(scope: scope, slot: slot)), as: RemoteChanges.self) else {
            throw SyncError("The changes didn't come through.")
        }
        return RemoteChanges(base: c.base, files: c.files.filter { !$0.path.isEmpty })
    }

    public func reviewDiff(_ slot: String, path: String) async throws -> String {
        try await ask(.reviewDiff(.init(path: path, slot: slot)), as: String.self)
    }

    public func fileFind(_ slot: String, _ query: String) async throws -> [String] {
        try await ask(.fileFind(.init(query: query, slot: slot))).list.compactMap(\.string)
    }

    public func fileRead(_ slot: String, _ path: String) async throws -> String {
        guard let text = try await ask(.fileRead(.init(path: path, slot: slot))).string else { throw SyncError("That file didn't come through.") }
        return text
    }

    /// The chat's folder's artifacts (`.lantern/artifacts/`), checked and newest first. Only for a Mac that lists "artifacts".
    public func artifacts(_ slot: String) async throws -> [Artifact] {
        try need("artifacts", "Update Lantern on your Mac to see artifacts here.")
        return artifactList(try await ask(.artifacts(.init(slot: slot))))
    }

    /// One artifact's text, by the name `artifacts` gave: Markdown and Mermaid as written, HTML and SVG with what makes a page
    /// reach a server on its own taken out by the Mac (the page is drawn with scripts off too).
    public func artifactRead(_ slot: String, _ name: String) async throws -> String {
        try need("artifacts", "Update Lantern on your Mac to see artifacts here.")
        guard let text = try await ask(.artifactRead(.init(name: name, slot: slot))).string else { throw SyncError("That artifact didn't come through.") }
        return text
    }

    /// How long the first piece of an artifact may take: the Mac reads and cleans the whole of it first. And each one after it.
    public static let firstPieceWait: Duration = .seconds(90)
    public static let pieceWait: Duration = .seconds(30)

    /// Where `name`'s words come from: in pieces from a Mac that lists "artifactpieces" (a page of any size, and everything else
    /// said between them), whole from an older one, which refuses a big page. With no session at all, the ask for a piece says so.
    public func artifactSource(_ slot: String, _ name: String) -> ArtifactSource {
        ArtifactSource(pieces: session == nil || has("artifactpieces"), piece: { from, version in
            if self.session != nil { try self.need("artifactpieces", "Update Lantern on your Mac to see this.") }
            let ask = Request.artifactPiece(.init(from: from, name: name, pictures: self.has("artifactpictures") ? true : nil, slot: slot, version: version))
            return try await self.ask(ask, as: RemoteArtifactPiece.self, within: from == 0 ? Self.firstPieceWait : Self.pieceWait)
        }, whole: { try await self.artifactRead(slot, name) })
    }

    /// Where the pictures beside one of `slot`'s pages come from, on a Mac that lists "artifactpictures" (no other links one).
    public func pictureSource(_ slot: String) -> PagePictureSource {
        PagePictureSource { name, from, version, width in
            if self.session != nil { try self.need("artifactpictures", "Update Lantern on your Mac to see this.") }
            let ask = Request.artifactPicture(.init(from: from, name: name, slot: slot, version: version, width: width))
            return try await self.ask(ask, as: RemoteArtifactPicture.self, within: from == 0 ? Self.firstPieceWait : Self.pieceWait)
        }
    }

    public func stepOutput(_ slot: String, toolUseId: String) async throws -> String {
        try await ask(.stepOutput(.init(slot: slot, toolUseId: toolUseId)), as: String.self)
    }

    public func loadEarlier(_ slot: String) async throws {
        let hidden = state.views[slot]?.hidden ?? 0
        guard hidden > 0, !loadingEarlier.contains(slot) else { return }
        loadingEarlier.insert(slot)
        defer { loadingEarlier.remove(slot) }
        let page = try await ask(.earlier(.init(hidden: hidden, slot: slot)), as: EarlierPage.self)
        apply(.earlier(slot: slot, events: page.events, hidden: page.hidden))
        Task { await self.refreshWaiting() }
    }

    // MARK: The rest the Mac offers

    public func insights(_ range: InsightsRange) async throws -> Insights {
        try need("insights", "This Mac can't show insights yet. Update Lantern on it.")
        return try await ask(.insights(.init(range: range)), as: Insights.self, within: Session.uploadWait)
    }

    public func todos(_ project: String) async throws -> RemoteUserTodos {
        try need("todos", "This Mac can't show to-dos yet. Update Lantern on it.")
        return try await ask(.todos(.init(project: project)), as: RemoteUserTodos.self)
    }

    public func todoEdit(_ project: String, _ edit: RemoteTodoEdit) async throws -> RemoteUserTodos {
        try need("todos", "This Mac can't show to-dos yet. Update Lantern on it.")
        return try await ask(.todoEdit(.init(edit: edit, project: project)), as: RemoteUserTodos.self)
    }

    public func pairOffer() async throws -> PairOffer {
        try await ask(.pairOffer, as: PairOffer.self)
    }

    public func storage() async throws -> RemoteStorage {
        try await ask(.storage, as: RemoteStorage.self)
    }

    public func storageScan() async throws -> Bool {
        try await ask(.storageScan) == .bool(true)
    }

    public func storageClear(_ ids: [String]) async throws -> JSONValue? {
        try await ask(.storageClear(.init(ids: ids)))
    }

    public func pulls(_ slot: String, fresh: Bool = false) async throws -> RemotePulls {
        try need("pulls", "Update Lantern on your Mac to see pull requests here.")
        return try await ask(.pulls(.init(fresh: fresh, slot: slot)), as: RemotePulls.self, within: Self.slowWait)
    }

    public func pullStep(_ slot: String, key: String) async throws -> String {
        try need("pulls", "Update Lantern on your Mac to do that from here.")
        return try await ask(.pullStep(.init(key: key, slot: slot)), as: String.self, within: Self.slowWait)
    }

    public func dashboards(_ slot: String) async throws -> [RemoteDashboard] {
        try need("dashboards", "Update Lantern on your Mac to see dashboards here.")
        return try await ask(.dashboards(.init(slot: slot)), as: [RemoteDashboard].self)
    }

    public func dashboardTrust(_ slot: String, file: String, hash: String) async throws {
        try need("dashboards", "Update Lantern on your Mac to do that from here.")
        _ = try await ask(.dashboardTrust(.init(file: file, hash: hash, slot: slot)))
    }

    // MARK: Ship (a project's release as one card)

    /// A project's release card: what would ship, the draft, and what may be started now. `folder` is one of Request.projects' ids.
    public func ship(_ folder: String) async throws -> RemoteShip {
        try needShip()
        return try await ask(.ship(.init(folder: folder)), as: RemoteShip.self, within: Self.slowWait)
    }

    /// Starts a ship or a publish, as the offer the Mac showed (its token says which). Never an install or a roll back, and nothing the
    /// Mac didn't offer: the Mac checks the token against what it would run now, and refuses any other. Call it right after the person
    /// confirmed (Face ID): it first asks the Mac for the one-time code a start needs (good once, for two minutes, for this offer only),
    /// then starts with it, so a start that wasn't just confirmed here is refused by the Mac.
    public func shipStart(_ folder: String, _ offer: RemoteShipOffer) async throws {
        try needShip()
        guard shipPhoneMay(offer) else { throw SyncError("A phone can start a ship or a publish. Do the rest on your Mac.") }
        guard offer.token.count == 64, offer.token.allSatisfy(\.isHexDigit) else { throw SyncError("That offer isn't one your Mac made.") }
        let confirm = try await ask(.shipPrepare(.init(folder: folder, token: offer.token)), as: RemoteShipConfirm.self, within: Self.slowWait)
        _ = try await ask(.shipStart(.init(action: offer.action, folder: folder, nonce: confirm.nonce, token: offer.token, which: offer.which)), within: Self.slowWait)
    }

    /// Stops the project's release that is running.
    public func shipStop(_ folder: String) async throws {
        try needShip()
        _ = try await ask(.shipStop(.init(folder: folder)))
    }

    /// Hands the Mac the push token of this phone's Ship Live Activity for the project (nil: forget it).
    public func shipLive(_ folder: String, token: String?) async throws {
        try needShip()
        _ = try await ask(.shipLive(.init(folder: folder, token: token)))
    }

    private func needShip() throws {
        try need("ship", "Update Lantern on your Mac to ship from here.")
    }

    public func registerPushToken(_ token: String) async throws {
        _ = try await ask(.pushToken(.init(token: token)))
    }

    /// Gives the Mac the key this phone made for its notifications' words. Only to a Mac that lists "pushkey".
    public func registerPushKey(_ key: String) async throws {
        guard has("pushkey") else { return }
        _ = try await ask(.pushKey(.init(key: key)))
    }

    /// Tells the Mac which card this phone shows on its lock screen (nil: none now), and its token for starting one by push.
    /// Says whether the Mac had ended the card it was told of (its chats went quiet while the phone was away).
    @discardableResult
    public func liveActivity(card: RemoteLiveCard?, startToken: String? = nil) async throws -> Bool {
        guard has("liveactivity") else { return false }
        let reply = try await ask(.liveActivity(.init(card: card, startToken: startToken)))
        if case let .object(o)? = reply, case .bool(true)? = o["ended"] { return true }
        return false
    }
}
