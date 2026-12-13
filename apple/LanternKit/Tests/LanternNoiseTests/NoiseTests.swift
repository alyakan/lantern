import Foundation
import Testing
@testable import LanternNoise

/// The Mac's own handshakes (snow, with fixed keys) recorded by src-tauri's secure.rs tests, and the published Noise test
/// vectors (cacophony's): the phone's Noise must match both byte for byte.
private struct MacCase: Decodable {
    struct Frames: Decodable {
        let plain: String
        let frames: [String]
    }

    let impostor: Bool
    let pattern: String
    let psk: String
    let phone_static: String
    let phone_ephemeral: String
    let mac_static: String
    let messages: [String]
    let phone_to_mac: Frames
    let mac_to_phone: Frames
}

private struct Vector: Decodable {
    struct Message: Decodable {
        let payload: String
        let ciphertext: String
    }

    let protocol_name: String
    let init_prologue: String
    let init_psks: [String]
    let init_static: String
    let init_ephemeral: String
    let resp_static: String
    let handshake_hash: String
    let messages: [Message]
}

private func load<T: Decodable>(_ name: String) throws -> T {
    let url = try #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
    return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
}

private func bytes(_ hex: String) -> [UInt8] {
    var out: [UInt8] = []
    var index = hex.startIndex
    while index < hex.endIndex {
        let next = hex.index(index, offsetBy: 2)
        out.append(UInt8(hex[index ..< next], radix: 16)!)
        index = next
    }
    return out
}

private func hex(_ bytes: [UInt8]) -> String {
    bytes.map { String(format: "%02x", $0) }.joined()
}

private func macCases() throws -> [MacCase] {
    try load("noise-vectors")
}

/// Plays the phone's side of a case's handshake with its fixed keys; the Mac's message is the one snow recorded.
private func replay(_ c: MacCase) throws -> (first: [UInt8], third: [UInt8], channel: Channel) {
    let phone = try Keypair(privateKey: bytes(c.phone_static))
    let mac = try Keypair(privateKey: bytes(c.mac_static)).publicKey
    let hs = c.psk.isEmpty
        ? try Handshake.connect(phone: phone, macKey: mac, fixedEphemeral: bytes(c.phone_ephemeral))
        : try Handshake.pair(phone: phone, macKey: mac, secret: bytes(c.psk), fixedEphemeral: bytes(c.phone_ephemeral))
    let first = try hs.write()
    _ = try hs.read(bytes(c.messages[1]))
    let third = try hs.write()
    let ciphers = try hs.finish()
    return (first, third, Channel(send: ciphers.send, receive: ciphers.receive))
}

@Suite("The phone's Noise against the Mac's, byte for byte")
struct MacTranscriptTests {
    @Test func hasBothHandshakesRecorded() throws {
        let cases = try macCases()
        #expect(Set(cases.filter { !$0.impostor }.map(\.pattern)) == [Noise.pairPattern, Noise.connectPattern])
        #expect(cases.filter(\.impostor).count == 1)
    }

    @Test func writesTheSameHandshakeMessages() throws {
        for c in try macCases() {
            let r = try replay(c)
            #expect(hex(r.first) == c.messages[0], "\(c.pattern)")
            #expect(hex(r.third) == c.messages[2], "\(c.pattern)")
        }
    }

    @Test func sealsTheWayTheMacReadsAndReadsTheMacs() throws {
        for c in try macCases() {
            let r = try replay(c)
            #expect(try r.channel.seal(Array(c.phone_to_mac.plain.utf8)).map(hex) == c.phone_to_mac.frames)
            var last: [UInt8]?
            for frame in c.mac_to_phone.frames {
                last = try r.channel.open(bytes(frame))
            }
            #expect(last.map { String(decoding: $0, as: UTF8.self) } == c.mac_to_phone.plain)
        }
    }
}

@Suite("The phone only talks to the Mac it paired with")
struct PinningTests {
    @Test func aMacWithAnotherKeyIsRefusedBeforeThePhonesKeyIsSent() throws {
        for c in try macCases() {
            let phone = try Keypair(privateKey: bytes(c.phone_static))
            let someoneElse = try Keypair(privateKey: [UInt8](repeating: 42, count: 32)).publicKey
            let hs = c.psk.isEmpty
                ? try Handshake.connect(phone: phone, macKey: someoneElse, fixedEphemeral: bytes(c.phone_ephemeral))
                : try Handshake.pair(phone: phone, macKey: someoneElse, secret: bytes(c.psk), fixedEphemeral: bytes(c.phone_ephemeral))
            _ = try hs.write()
            #expect(throws: NoiseError.macKeyMismatch) { try hs.read(bytes(c.messages[1])) }
            #expect(throws: NoiseError.self) { try hs.write() }
        }
    }

    @Test func theWrongSecretMakesALastMessageTheMacWontAccept() throws {
        let c = try #require(try macCases().first { !$0.psk.isEmpty })
        let phone = try Keypair(privateKey: bytes(c.phone_static))
        let mac = try Keypair(privateKey: bytes(c.mac_static)).publicKey
        var wrong = bytes(c.psk)
        wrong[0] ^= 1
        let hs = try Handshake.pair(phone: phone, macKey: mac, secret: wrong, fixedEphemeral: bytes(c.phone_ephemeral))
        #expect(hex(try hs.write()) == c.messages[0])
        _ = try hs.read(bytes(c.messages[1]))
        #expect(hex(try hs.write()) != c.messages[2])
    }

    @Test func turnsAreKept() throws {
        let c = try #require(try macCases().first)
        let hs = try Handshake.connect(phone: Keypair(privateKey: bytes(c.phone_static)), macKey: [UInt8](repeating: 0, count: 32))
        #expect(throws: NoiseError.notMacsTurn) { try hs.read([UInt8](repeating: 0, count: 96)) }
        #expect(throws: NoiseError.notFinished) { try hs.finish() }
    }

    @Test func aPairingSecretIs32Bytes() throws {
        let phone = try Keypair(privateKey: [UInt8](repeating: 1, count: 32))
        #expect(throws: NoiseError.badSecret) { try Handshake.pair(phone: phone, macKey: phone.publicKey, secret: [1, 2, 3]) }
    }
}

@Suite("The channel")
struct ChannelTests {
    private func connectCase() throws -> MacCase {
        try #require(try macCases().first { $0.psk.isEmpty && !$0.impostor })
    }

    @Test func splitsABigMessageAndRefusesOnePastTheLimit() throws {
        let channel = try replay(connectCase()).channel
        #expect(try channel.seal([UInt8](repeating: 0, count: 200_000)).count == 4)
        #expect(try channel.seal([]).count == 1)
        #expect(throws: NoiseError.tooBig) { try channel.seal([UInt8](repeating: 0, count: (8 << 20) + 1)) }
    }

    @Test func closesAfterATamperedFrame() throws {
        let c = try connectCase()
        let channel = try replay(c).channel
        let good = bytes(c.mac_to_phone.frames[0])
        var bad = good
        bad[0] ^= 1
        #expect(throws: NoiseError.self) { try channel.open(bad) }
        #expect(throws: NoiseError.closed) { try channel.open(good) }
        #expect(throws: NoiseError.closed) { try channel.seal(Array("x".utf8)) }
    }

    @Test func refusesAReplayedFrameOrOneBiggerThanANoiseMessage() throws {
        let c = try connectCase()
        let channel = try replay(c).channel
        let frame = bytes(c.mac_to_phone.frames[0])
        #expect(try channel.open(frame) != nil)
        #expect(throws: NoiseError.self) { try channel.open(frame) }
        let fresh = try replay(c).channel
        #expect(throws: NoiseError.frameTooBig) { try fresh.open([UInt8](repeating: 0, count: 65536)) }
    }
}

@Suite("The published Noise test vectors")
struct PublishedVectorTests {
    @Test func coverBothPatterns() throws {
        let vectors: [Vector] = try load("cacophony-vectors")
        #expect(Set(vectors.map(\.protocol_name)) == [Noise.pairPattern, Noise.connectPattern])
    }

    @Test func handshakeHashAndTransportMessages() throws {
        let vectors: [Vector] = try load("cacophony-vectors")
        for v in vectors {
            let mac = try Keypair(privateKey: bytes(v.resp_static)).publicKey
            let psk = v.init_psks.first.map(bytes)
            let hs = try Handshake(phone: Keypair(privateKey: bytes(v.init_static)), pinned: mac, psk: psk, fixedEphemeral: bytes(v.init_ephemeral), prologue: bytes(v.init_prologue))
            let m = v.messages
            #expect(hex(try hs.write(payload: bytes(m[0].payload))) == m[0].ciphertext, "\(v.protocol_name)")
            #expect(hex(try hs.read(bytes(m[1].ciphertext))) == m[1].payload, "\(v.protocol_name)")
            #expect(hex(try hs.write(payload: bytes(m[2].payload))) == m[2].ciphertext, "\(v.protocol_name)")
            #expect(hex(hs.hash) == v.handshake_hash, "\(v.protocol_name)")
            let ciphers = try hs.finish()
            // After the handshake the responder speaks first, then they take turns.
            for (i, message) in m.dropFirst(3).enumerated() {
                if i % 2 == 0 {
                    #expect(hex(try ciphers.receive.decrypt(ad: [], bytes(message.ciphertext))) == message.payload)
                } else {
                    #expect(hex(try ciphers.send.encrypt(ad: [], bytes(message.payload))) == message.ciphertext)
                }
            }
        }
    }
}
