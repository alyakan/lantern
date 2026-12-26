import Foundation
import LanternNoise
import LanternProtocol

/// A place the Mac may answer at.
nonisolated struct Place: Equatable, Sendable {
    var host: String
    var port: Int
    /// Dialled over TLS: the Mac's public name, which works from anywhere.
    var secure = false
}

/// A link the Mac has let this phone in on, not yet read from: what it pushes waits in the link until a Session takes it.
struct Arrived {
    let link: any Link
    let channel: Channel
    let welcome: Welcome
    let host: String
    let secure: Bool
}

/// One try at getting in, over every address at once, so none waits for another: the addresses are dialled a moment apart, what
/// Bonjour finds as it finds it, and the first the Mac lets in wins; every other link is closed.
///
/// The Mac takes only a few handshakes at once, and a socket holds a place from the moment it opens. So the first socket to open
/// is taken through the handshake alone, the next follows only if that one isn't done shortly, and no more than `unfinished`
/// stand open. The way from anywhere is dialled a moment after the rest, or at once when nothing else is left to try; the Mac
/// keeps places of its own for it, so it waits for none of them.
final class Race {
    /// The most sockets open and not yet in (the Mac's HANDSHAKES_AT_ONCE is 4, and another device may want one).
    static let unfinished = 3
    /// The most places taken from Bonjour in one try. Its records are anyone's to make (the id in them is no secret), and they
    /// are dialled at once: this many leaves room for the addresses kept.
    static let found = 2

    struct Timing {
        /// How long each address has to open.
        var patience: Duration
        /// How long after one address the next is dialled.
        var stagger: Duration
        /// How long one handshake has alone before the next open socket starts its own.
        var headStart: Duration
        /// How long Bonjour looks.
        var search: Duration
        /// How long the addresses at hand have before the way from anywhere is dialled beside them.
        var anywhereAfter: Duration
    }

    private let transport: any Transport
    private let discovery: (any Discovery)?
    private let macId: String
    private let macName: String
    private let timing: Timing
    /// The handshake and hello over an open link.
    private let enter: @MainActor (any Link) async throws -> (Channel, Welcome)

    /// Still to dial, and every place ever queued, so none is dialled twice by being found twice.
    private var waiting: [Place] = []
    private var known: [Place] = []
    private var dialled = false
    /// Sockets on their way, open and waiting their turn, and in their handshake.
    private var opening = 0
    private var opened: [(place: Place, link: any Link)] = []
    private var entering: [(id: Int, link: any Link, secure: Bool)] = []
    /// The way from anywhere, until it is dialled.
    private var away: Place?
    private var awayDial: Task<Void, Never>?
    private var ids = 0
    private var searching = false
    private var finds = 0
    private var tasks: [Task<Void, Never>] = []
    private var nextDial: Task<Void, Never>?
    private var nextEntry: Task<Void, Never>?
    /// Whether the last handshake started still has its head start.
    private var alone = false
    private var why: (any Error)?
    private var over = false
    private var result: CheckedContinuation<Result<Arrived, any Error>, Never>?

    private let anywhere: Bool

    init(places: [Place], anywhere: Place?, macName: String, macId: String, transport: any Transport, discovery: (any Discovery)?, timing: Timing, enter: @escaping @MainActor (any Link) async throws -> (Channel, Welcome)) {
        self.macName = macName
        self.macId = macId
        self.transport = transport
        self.discovery = discovery
        self.timing = timing
        self.enter = enter
        self.anywhere = anywhere != nil
        away = anywhere
        for place in places where !known.contains(place) {
            known.append(place)
            waiting.append(place)
        }
    }

    /// The link the Mac let in, else why none was: a CancellationError when it was called off.
    func run() async -> Result<Arrived, any Error> {
        await withCheckedContinuation { c in
            guard !over else { return c.resume(returning: .failure(CancellationError())) }
            result = c
            search()
            dial()
            if away != nil {
                awayDial = Task { [wait = timing.anywhereAfter] in
                    try? await Task.sleep(for: wait)
                    if !Task.isCancelled { self.dialAway() }
                }
            }
            settle()
        }
    }

    /// Calls it off, closing every link it holds.
    func cancel() {
        finish(.failure(CancellationError()))
    }

    private func search() {
        guard let discovery else { return }
        searching = true
        tasks.append(Task {
            await discovery.find(within: timing.search) { found in
                guard !self.over, found.id == self.macId else { return }
                let place = Place(host: found.host, port: found.port)
                guard !self.known.contains(place), self.finds < Self.found else { return }
                self.finds += 1
                self.known.append(place)
                // Where it is now: before the addresses kept from another time.
                self.waiting.insert(place, at: 0)
                self.dial()
            }
            self.searching = false
            self.settle()
        })
    }

    /// The sockets open and not yet in that take one of the Mac's places on the local way.
    private var standing: Int {
        opened.count + entering.filter { !$0.secure }.count
    }

    /// Dials the next address, and the one after it a moment later.
    private func dial() {
        guard !over, !waiting.isEmpty, standing < Self.unfinished else { return }
        connect(waiting.removeFirst())
        nextDial?.cancel()
        nextDial = Task { [stagger = timing.stagger] in
            try? await Task.sleep(for: stagger)
            if !Task.isCancelled { self.dial() }
        }
    }

    private func dialAway() {
        guard !over, let place = away else { return }
        away = nil
        awayDial?.cancel()
        connect(place)
    }

    private func connect(_ place: Place) {
        dialled = true
        opening += 1
        tasks.append(Task {
            do {
                let link = place.secure
                    ? try await transport.openSecure(host: place.host, port: place.port, within: timing.patience)
                    : try await transport.open(host: place.host, port: place.port, within: timing.patience)
                self.opening -= 1
                self.arrived(place, link)
            } catch {
                self.opening -= 1
                // Nothing there: the next needn't wait for its turn.
                if !place.secure { self.dial() }
                self.settle()
            }
        })
    }

    private func arrived(_ place: Place, _ link: any Link) {
        if over { return link.close() }
        if place.secure { return handshake(place, link) }
        // Several opening together can be one too many: it is let go of, and dialled again should the others fail.
        guard standing < Self.unfinished else {
            link.close()
            waiting.append(place)
            return
        }
        opened.append((place, link))
        if !entering.contains(where: { !$0.secure }) || !alone { begin() }
    }

    /// Takes the next open socket through the handshake, which has the rest wait for a moment.
    private func begin() {
        guard !over, !opened.isEmpty else { return }
        let (place, link) = opened.removeFirst()
        alone = true
        nextEntry?.cancel()
        nextEntry = Task { [headStart = timing.headStart] in
            try? await Task.sleep(for: headStart)
            guard !Task.isCancelled else { return }
            self.alone = false
            self.begin()
        }
        handshake(place, link)
    }

    private func handshake(_ place: Place, _ link: any Link) {
        ids += 1
        let id = ids
        entering.append((id, link, place.secure))
        tasks.append(Task {
            do {
                let (channel, welcome) = try await enter(link)
                // Another was in first.
                guard !self.over else { return link.close() }
                self.entering.removeAll { $0.id == id }
                self.finish(.success(Arrived(link: link, channel: channel, welcome: welcome, host: place.host, secure: place.secure)))
            } catch {
                link.close()
                guard !self.over else { return }
                self.entering.removeAll { $0.id == id }
                self.failed(error, at: place.host)
            }
        })
    }

    private func failed(_ error: any Error, at host: String) {
        switch error {
        // It is the Mac, speaking another version: no other address changes that.
        case LinkError.protocolMismatch: return finish(.failure(error))
        case NoiseError.macKeyMismatch: why = LinkError.failed("Something at \(host) answered as another Mac, so this phone didn't talk to it.")
        case LinkError.unreachable: break
        default: why = error
        }
        begin()
        dial()
        settle()
    }

    /// Ends it once nothing is left that could still get in.
    private func settle() {
        guard !over, !searching, waiting.isEmpty, opening == 0, opened.isEmpty, entering.isEmpty else { return }
        // Everything at hand has failed: the way from anywhere needn't wait any longer.
        if away != nil { return dialAway() }
        // Nothing answered at all: said in words, not as a transport's error.
        let nothing = anywhere
            ? "Can't reach \(macName). It may be asleep or offline, or Remote control may be off in Lantern."
            : dialled
            ? "Can't reach \(macName). It may be asleep or offline. Away from home, check that Tailscale is on here and on the Mac, and that Remote control is on in Lantern."
            : "Can't find \(macName). Check that it's awake, and that Tailscale is on if you're away from home."
        finish(.failure(why ?? LinkError.failed(nothing)))
    }

    private func finish(_ outcome: Result<Arrived, any Error>) {
        guard !over else { return }
        over = true
        nextDial?.cancel()
        nextEntry?.cancel()
        awayDial?.cancel()
        for task in tasks { task.cancel() }
        for socket in opened { socket.link.close() }
        for socket in entering { socket.link.close() }
        opened = []
        entering = []
        tasks = []
        result?.resume(returning: outcome)
        result = nil
    }
}
