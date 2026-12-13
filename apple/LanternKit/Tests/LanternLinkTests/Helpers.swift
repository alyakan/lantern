import Foundation
import LanternLink
import LanternNoise
import LanternProtocol
import LanternTestSupport

/// Lets the main actor's other work run until `done` holds, or about two seconds pass. Says whether it held.
@discardableResult
func until(_ done: () -> Bool, tries: Int = 400) async -> Bool {
    for _ in 0 ..< tries {
        if done() { return true }
        try? await Task.sleep(for: .milliseconds(5))
    }
    return done()
}

/// Lets queued main-actor work run a few times over.
func settle(_ times: Int = 30) async {
    for _ in 0 ..< times { await Task.yield() }
}

func sleep(_ ms: Int) async {
    try? await Task.sleep(for: .milliseconds(ms))
}

/// The words of what `body` throws, or nil when it doesn't.
func thrown(_ body: () async throws -> Void) async -> String? {
    do {
        try await body()
        return nil
    } catch {
        return error.localizedDescription
    }
}

extension ConnectionState {
    var kind: String {
        switch self {
        case .unpaired: "unpaired"
        case .connecting: "connecting"
        case .connected: "connected"
        case .offline: "offline"
        }
    }

    var host: String? {
        if case let .connected(_, host) = self { host } else { nil }
    }

    var reason: String? {
        if case let .offline(reason, _) = self { reason } else { nil }
    }

    var retryIn: Duration? {
        if case let .offline(_, retryIn) = self { retryIn } else { nil }
    }
}

typealias PhoneKeys = (device: Keypair, ephemeral: [UInt8], macKey: [UInt8], secret: [UInt8]?)

func offer(_ k: PhoneKeys, hosts: [String] = ["192.168.1.20"], secret: [UInt8]? = nil) -> PairingOffer {
    PairingOffer(macKey: k.macKey, secret: secret ?? k.secret!, hosts: hosts, port: 47123, macName: "Code's Mac", expiresAt: .infinity)
}

func paired(_ k: PhoneKeys, hosts: [String] = ["192.168.1.20"], name: String = "Test Mac") -> PairedMac {
    PairedMac(macKey: Base64URL.encode(k.macKey), deviceKey: Base64URL.encode(k.device.privateKey), hosts: hosts, port: 47123, macName: name)
}

/// A connection to a fake Mac, with everything it says kept.
final class Rig {
    let mac: FakeMac
    let store = MemoryStore()
    var states: [ConnectionState] = []
    var pushed: [ServerMessage] = []
    var waits: [Duration] = []
    var sessions: [Session] = []
    let k: PhoneKeys
    let conn: Connection

    init(_ c: MacCase = .pair, _ o: FakeMac.Options = .init(), transport: (any Transport)? = nil) {
        mac = FakeMac(c, o)
        k = c.phone
        conn = Connection(transport: transport ?? mac, store: store, deviceName: "Test phone", appVersion: "1.0")
        let k = k
        conn.newKey = { k.device }
        conn.fixedEphemeral = k.ephemeral
        conn.onPushed = { [weak self] in self?.pushed.append($0) }
        conn.onState = { [weak self] in self?.states.append($0) }
        conn.onSession = { [weak self] in self?.sessions.append($0) }
        conn.wait = { [weak self] d in
            self?.waits.append(d)
            await Task.yield()
        }
    }

    var last: ConnectionState? { states.last }
}

/// A pause that doesn't end by itself within a test.
let forever: (Duration) async -> Void = { _ in try? await Task.sleep(for: .seconds(3600)) }
