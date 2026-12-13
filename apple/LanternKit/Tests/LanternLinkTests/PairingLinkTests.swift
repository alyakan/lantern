import Foundation
import LanternLink
import Testing

private let key = Base64URL.encode([UInt8](repeating: 1, count: 32))
private let secret = Base64URL.encode([UInt8](repeating: 9, count: 32))

/// The shape the Mac's pairing_link writes (src-tauri/src/remote/pairing.rs).
private func link(_ over: [String: String] = [:]) -> String {
    let order = ["v", "k", "s", "h", "p", "n", "e"]
    let base: [String: String] = ["v": "1", "k": key, "s": secret, "h": "192.168.1.20%2C10.0.0.5", "p": "47123", "n": "Aly%27s%20MacBook%20Pro", "e": "1000"]
    let merged = base.merging(over) { $1 }
    return "lantern://pair?" + order.map { "\($0)=\(merged[$0]!)" }.joined(separator: "&")
}

private func error(_ r: Result<PairingOffer, PairingCodeError>) -> String? {
    if case let .failure(e) = r { e.message } else { nil }
}

@Suite("Reading a pairing code")
struct PairingLinkTests {
    @Test func takesTheMacsKeyTheSecretItsAddressesPortAndName() throws {
        let o = try readPairingLink(link(), now: 0).get()
        #expect(o.macKey == [UInt8](repeating: 1, count: 32))
        #expect(o.secret == [UInt8](repeating: 9, count: 32))
        #expect(o.hosts == ["192.168.1.20", "10.0.0.5"])
        #expect(o.port == 47123)
        #expect(o.macName == "Aly's MacBook Pro")
        #expect(o.expiresAt == 1000)
    }

    @Test func refusesAnotherAppsCodeADamagedOneAndAnExpiredOneSayingWhich() {
        #expect(error(readPairingLink("https://example.com/pair", now: 0)) == "That isn't a Lantern pairing code.")
        #expect(error(readPairingLink("not a url", now: 0)) == "That isn't a Lantern pairing code.")
        #expect(error(readPairingLink(link(["v": "2"]), now: 0)) == "That code is from a newer Lantern. Update this app.")
        #expect(error(readPairingLink(link(["k": "short"]), now: 0)) == "That code is damaged. Show a new one on your Mac.")
        #expect(error(readPairingLink(link(["p": "99999"]), now: 0)) == "That code is damaged. Show a new one on your Mac.")
        #expect(error(readPairingLink(link(), now: 1000)) == "That code has expired. Show a new one on your Mac.")
    }

    @Test func dialsOnlyPrivateAddressesFromACode() throws {
        let o = try readPairingLink(link(["h": "8.8.8.8%2C192.168.1.4%2Cevil.example%2C172.16.0.1%2C172.32.0.1%2C10.0.0.300"]), now: 0).get()
        #expect(o.hosts == ["192.168.1.4", "172.16.0.1"])
    }

    @Test func keepsTheMacsTailscaleAddressFromACode() throws {
        let o = try readPairingLink(link(["h": "192.168.68.107%2C100.90.157.106%2C100.63.0.1%2C100.128.0.1"]), now: 0).get()
        #expect(o.hosts == ["192.168.68.107", "100.90.157.106"])
    }

    @Test func roundTripsURLSafeBase64() throws {
        let b = (0 ..< 33).map { UInt8(($0 * 7) & 0xFF) }
        #expect(try Base64URL.decode(Base64URL.encode(b)) == b)
        #expect(throws: (any Error).self) { try Base64URL.decode("not+safe") }
    }
}
