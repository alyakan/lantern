import Foundation
import LanternNoise
import LanternProtocol

/// Why talking to the Mac failed, in words for the user.
nonisolated public enum LinkError: Error, LocalizedError, Equatable {
    /// The Mac speaks another version of the protocol: which side needs updating.
    case protocolMismatch(theirs: Int)
    /// The Mac closed the link, or went quiet, during the handshake.
    case noAnswer(String)
    /// The Mac hung up on the pairing code: it was used, expired or wrong, which another address of the Mac won't change.
    case refused(String)
    /// A request on an open connection got no answer in its time (an answer that is an error is not this).
    case noReply
    /// A request that couldn't reach the Mac at all: the connection was gone, or closed while it waited.
    case linkLost(String)
    /// Nothing answered at an address (or it answered too slowly).
    case unreachable(String)
    /// The Mac's own answer was an error.
    case mac(String)
    case failed(String)

    public var errorDescription: String? {
        switch self {
        case let .protocolMismatch(theirs):
            theirs > Session.protocolVersion
                ? "Your Mac's Lantern is newer than this app. Update the app."
                : "Your Mac's Lantern is older than this app. Update Lantern on your Mac."
        case .noReply: "Your Mac didn't answer in time."
        case let .noAnswer(m), let .refused(m), let .linkLost(m), let .unreachable(m), let .mac(m), let .failed(m): m
        }
    }
}

public typealias Welcome = ServerMessage.Welcome

private let notTaken = "Your Mac didn't take this code. Show a new one on your Mac and try again."
private let closedWords = "The connection to your Mac closed."

private func sendMessage(_ link: any Link, _ channel: Channel, _ msg: ClientMessage) throws {
    for frame in try channel.seal(Array(JSONEncoder().encode(msg))) { try link.send(frame) }
}

/// The Mac's next whole message (nil: the link closed or went quiet for `within`). `heard` is told of each frame on the way
/// that the channel opened (one the Mac sealed, not anything that came down the wire).
private func nextMessage(_ link: any Link, _ channel: Channel, within: Duration? = nil, heard: (() -> Void)? = nil) async throws -> ServerMessage? {
    while true {
        guard let frame = await link.next(within: within) else { return nil }
        let plain = try channel.open(frame)
        heard?()
        if let plain { return try JSONDecoder().decode(ServerMessage.self, from: Data(plain)) }
    }
}

/// What came from the Mac on an open connection: a message, or one in a shape this phone can't read (a newer Mac's), with the
/// id of the request it answers when it says so.
private enum Heard {
    case message(ServerMessage)
    case unreadable(answering: Int?)
}

/// Like `nextMessage`, but a message that doesn't decode is handed back as such rather than ending the connection: only a frame
/// that doesn't open (the channel) is fatal.
private func nextHeard(_ link: any Link, _ channel: Channel, heard: (() -> Void)? = nil) async throws -> Heard? {
    while true {
        guard let frame = await link.next(within: nil) else { return nil }
        let plain = try channel.open(frame)
        heard?()
        guard let plain else { continue }
        do {
            return .message(try JSONDecoder().decode(ServerMessage.self, from: Data(plain)))
        } catch {
            let loose = (try? JSONSerialization.jsonObject(with: Data(plain))) as? [String: Any]
            return .unreadable(answering: loose?["type"] as? String == "response" ? loose?["id"] as? Int : nil)
        }
    }
}

private let unreadableAnswer = "Your Mac's answer couldn't be read here. Update Lantern on your Mac and this app."

public struct HandshakeOptions {
    /// Pairing: the QR code's secret. Connecting again: none.
    public var secret: [UInt8]?
    public var deviceName: String
    public var appVersion: String
    /// Tests only: the ephemeral key, to replay a recorded handshake.
    public var fixedEphemeral: [UInt8]?
    /// How long the Mac has for each step of the handshake.
    public var stepWait: Duration = Session.stepWait

    public init(secret: [UInt8]? = nil, deviceName: String, appVersion: String, fixedEphemeral: [UInt8]? = nil, stepWait: Duration = Session.stepWait) {
        self.secret = secret
        self.deviceName = deviceName
        self.appVersion = appVersion
        self.fixedEphemeral = fixedEphemeral
        self.stepWait = stepWait
    }
}

/// Runs the handshake over `link` and says hello: the open channel and the Mac's welcome. Throws on any failure.
public func comeIn(_ link: any Link, device: Keypair, macKey: [UInt8], _ o: HandshakeOptions) async throws -> (Channel, Welcome) {
    let hs = try o.secret.map { try Handshake.pair(phone: device, macKey: macKey, secret: $0, fixedEphemeral: o.fixedEphemeral) }
        ?? Handshake.connect(phone: device, macKey: macKey, fixedEphemeral: o.fixedEphemeral)
    try link.send([o.secret == nil ? Noise.connectByte : Noise.pairByte])
    try link.send(hs.write())
    // A Mac with no code on screen (or one already used) closes right away; one that is asleep says nothing.
    guard let second = await link.next(within: o.stepWait) else {
        if o.secret != nil { throw link.isClosed ? LinkError.refused(notTaken) : LinkError.noAnswer(notTaken) }
        throw LinkError.noAnswer("Your Mac didn't answer.")
    }
    _ = try hs.read(second)
    try link.send(hs.write())
    let ciphers = try hs.finish()
    let channel = Channel(send: ciphers.send, receive: ciphers.receive)
    try sendMessage(link, channel, .hello(.init(appVersion: o.appVersion, deviceName: o.deviceName, features: Session.phoneFeatures, protocol: Session.protocolVersion)))
    guard case let .welcome(welcome) = try await nextMessage(link, channel, within: o.stepWait) else {
        if o.secret != nil { throw link.isClosed ? LinkError.refused(notTaken) : LinkError.noAnswer(notTaken) }
        throw LinkError.noAnswer("Your Mac didn't let this phone in. Pair it again.")
    }
    guard welcome.protocol == Session.protocolVersion else { throw LinkError.protocolMismatch(theirs: welcome.protocol) }
    return (channel, welcome)
}

/// An open connection: ask the Mac things, and hear what it pushes (events, resets, the chat list).
public final class Session {
    nonisolated public static let protocolVersion = 1
    public static let stepWait: Duration = .seconds(10)
    public static let answerWait: Duration = .seconds(15)
    /// What a request that carries photos has: they are megabytes to get across, perhaps over a mobile connection.
    public static let uploadWait: Duration = .seconds(120)
    /// Whether a widget's own script runs in a shipped build, so it answers a finger (see WidgetBox). The Mac asks Claude for
    /// touch only from a phone that says it (`widgettouch`). On with two things not shown: WidgetBoxTests has run on iOS 26.5
    /// only, so nothing in it is shown for a later iOS; and two of its ways out are marked open, having no working control
    /// (a name looked up for a link not pressed, and speculation rules, which WebKit has off and a test holds it to).
    public static let widgetTouch = true

    /// What this app can read beyond protocol 1, said in its hello: a Mac sends it nothing it doesn't list.
    public static let phoneFeatures = ["extras", "desk", "single", "provider_usage", "work", "webclaude", "shapeitlive", "ship", "tweakvideo", "widgets"]
        + (widgetTouch ? ["widgettouch"] : [])

    public let welcome: Welcome
    private let link: any Link
    private let channel: Channel
    private let onPushed: (ServerMessage) -> Void
    private var ids = 0
    private var answers: [Int: CheckedContinuation<JSONValue?, any Error>] = [:]
    private var hearing: [Int: () -> Void] = [:]
    private var reader: Task<Void, Never>?
    /// How many asks haven't come back to whoever made them, and who waits for that to be none (see `end`).
    private var asking = 0
    private var drained: [CheckedContinuation<Void, Never>] = []
    /// The asks on their way that change something on the Mac, and those of them that carry photos.
    private var changes = 0
    private var uploads = 0
    private var uploadBegan = ContinuousClock.now
    private var uploadEnded: ContinuousClock.Instant?
    /// Whether the connection is still open (it closes for good, never opening again).
    public private(set) var isOpen = true

    public init(link: any Link, channel: Channel, welcome: Welcome, onPushed: @escaping (ServerMessage) -> Void) {
        self.link = link
        self.channel = channel
        self.welcome = welcome
        self.onPushed = onPushed
        reader = Task { await self.read() }
    }

    /// Whether something asked of the Mac that changes it is still waiting for its answer: cutting the link now would leave the
    /// user not knowing whether it happened.
    var isChanging: Bool { changes > 0 }

    /// When an upload last got further (or ended), nil when this link never had one. A link that is sending one can't be heard
    /// from until it has left, so this is what tells it from a dead one.
    var uploadMoved: ContinuousClock.Instant? {
        uploads > 0 ? max(uploadBegan, link.lastSent ?? uploadBegan) : uploadEnded
    }

    /// Asking again only shows the same: nothing is lost with a link that drops one of these.
    private static func onlyReads(_ request: Request) -> Bool {
        switch request {
        case .listChats, .listWaiting, .subscribe, .unsubscribe, .earlier, .permissionImage, .messagePicture, .closeCheck, .threadStory, .threadPicture,
             .projects, .controls, .conversationSettings, .setHighlights, .diff, .changes, .reviewDiff, .artifacts, .artifactRead, .artifactPiece, .fileFind, .fileRead,
             .stepOutput, .storage, .todos, .desk, .work, .webCards, .pulls, .dashboards, .insights:
            true
        default:
            false
        }
    }

    private static func carriesPhotos(_ request: Request) -> Bool {
        switch request {
        case let .send(s): s.images?.isEmpty == false
        case let .newChat(n): n.images?.isEmpty == false
        default: false
        }
    }

    /// Returns once the connection has closed.
    public func done() async {
        await reader?.value
    }

    /// Asks the Mac; its answer, or its error (in words for the user).
    public func ask(_ request: Request, within wait: Duration = Session.answerWait) async throws -> JSONValue? {
        // A connection that is gone answers at once, not after the wait for an answer that can't come.
        guard isOpen else { throw LinkError.linkLost(closedWords) }
        ids += 1
        let id = ids
        asking += 1
        let change = !Self.onlyReads(request), upload = Self.carriesPhotos(request)
        if change { changes += 1 }
        if upload {
            if uploads == 0 { uploadBegan = .now }
            uploads += 1
        }
        defer {
            if change { changes -= 1 }
            if upload {
                uploads -= 1
                uploadEnded = .now
            }
            asking -= 1
            if asking == 0 {
                for c in drained { c.resume() }
                drained = []
            }
        }
        return try await withCheckedThrowingContinuation { c in
            answers[id] = c
            Task {
                try? await Task.sleep(for: wait)
                self.answers.removeValue(forKey: id)?.resume(throwing: LinkError.noReply)
            }
            do {
                try sendMessage(link, channel, .request(.init(id: id, request: request)))
            } catch {
                answers.removeValue(forKey: id)?.resume(throwing: LinkError.linkLost(error.localizedDescription))
            }
        }
    }

    /// Asks the Mac and reads its answer as `T`.
    public func ask<T: Decodable>(_ request: Request, as _: T.Type, within wait: Duration = Session.answerWait) async throws -> T {
        let value = try await ask(request, within: wait) ?? .null
        return try JSONDecoder().decode(T.self, from: JSONEncoder().encode(value))
    }

    /// Whether the Mac is still there: true once it answers something small, false when nothing comes from it for `wait`. A big
    /// catch-up can hold the answer up on a slow link, so each frame of it gives the Mac `wait` more, up to `most` in all.
    /// Frames alone don't make it true: a phone back from sleep may be handed a few that were on their way before the link died.
    public func alive(within wait: Duration, most: Duration = Session.answerWait) async -> Bool {
        ids += 1
        let key = ids
        return await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            let probe = Probe(wait: wait, resume: c) { [weak self] in self?.hearing.removeValue(forKey: key) }
            probe.arm()
            hearing[key] = { probe.arm() }
            // An answer that is an error is still an answer. Nothing back, or a link that couldn't carry the question, is not.
            Task {
                do {
                    _ = try await self.ask(.listWaiting, within: most)
                    probe.settle(true)
                } catch LinkError.noReply {
                    probe.settle(false)
                } catch LinkError.linkLost {
                    probe.settle(false)
                } catch {
                    probe.settle(true)
                }
            }
        }
    }

    /// One `alive` check: settles once, false when its timer runs out first.
    private final class Probe {
        private let wait: Duration
        private var resume: CheckedContinuation<Bool, Never>?
        private let done: () -> Void
        private var timer: Task<Void, Never>?

        init(wait: Duration, resume: CheckedContinuation<Bool, Never>, done: @escaping () -> Void) {
            self.wait = wait
            self.resume = resume
            self.done = done
        }

        func arm() {
            timer?.cancel()
            timer = Task { [weak self, wait] in
                try? await Task.sleep(for: wait)
                if !Task.isCancelled { self?.settle(false) }
            }
        }

        func settle(_ up: Bool) {
            guard let resume else { return }
            self.resume = nil
            timer?.cancel()
            done()
            resume.resume(returning: up)
        }
    }

    public func close() {
        isOpen = false
        link.close()
    }

    /// Closes, and returns once everything that was waiting on an answer has been told there is none.
    public func end() async {
        close()
        await done()
        // Whoever asked runs on to its next wait before this is taken up again: they share the main actor.
        if asking > 0 { await withCheckedContinuation { drained.append($0) } }
    }

    private func read() async {
        do {
            while let heard = try await nextHeard(link, channel, heard: { [weak self] in self?.hearing.values.forEach { $0() } }) {
                guard case let .message(msg) = heard else {
                    // Skipped; a request it answered fails now rather than waiting out its time.
                    if case let .unreadable(id?) = heard { answers.removeValue(forKey: id)?.resume(throwing: LinkError.failed(unreadableAnswer)) }
                    continue
                }
                switch msg {
                case let .response(r):
                    guard let waiting = answers.removeValue(forKey: r.id) else { continue }
                    if let error = r.error { waiting.resume(throwing: LinkError.mac(error)) } else { waiting.resume(returning: r.ok) }
                case .welcome:
                    continue
                default:
                    onPushed(msg)
                }
            }
        } catch {
            // A frame that didn't open: the channel is closed, and so is the link.
        }
        isOpen = false
        link.close()
        for (_, w) in answers { w.resume(throwing: LinkError.linkLost(closedWords)) }
        answers = [:]
    }
}
