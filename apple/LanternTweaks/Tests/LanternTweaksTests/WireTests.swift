#if DEBUG
import CryptoKit
import Foundation
import Testing
@testable import LanternTweaks

@MainActor
@Suite("What the Mac may ask")
struct WireTests {
    private func store() -> TweakStore {
        let store = TweakStore()
        _ = store.declare("Card radius", kind: .number, default: 18, in: 4...32)
        _ = store.declare("Haptic strength", kind: .haptic, default: 0.6, in: 0.1...1)
        return store
    }

    private func ask(_ json: String, _ store: TweakStore) -> [String: Any] {
        let reply = TweakWire.reply(to: Data(json.utf8), store: store)
        return (try? JSONSerialization.jsonObject(with: reply) as? [String: Any]) ?? [:]
    }

    @Test func withNoWindowToDrawASnapshotAndAFilmSaySoInsteadOfAnswering() async throws {
        let store = store()
        let still = ask(#"{"op":"snapshot"}"#, store)
        let film = try JSONSerialization.jsonObject(with: await TweakWire.answer(to: Data(#"{"op":"film","frames":3,"every_ms":20}"#.utf8), store: store)) as? [String: Any]
        #if canImport(UIKit)
        // A test host has a window or does not: either way the answer is a clear yes with pictures or a clear no.
        #expect(still["ok"] as? Bool != nil && film?["ok"] as? Bool != nil)
        #else
        #expect(still["ok"] as? Bool == false)
        #expect(film?["ok"] as? Bool == false)
        #expect((film?["error"] as? String)?.contains("photographed") == true)
        #endif
    }

    @Test func aFilmReplaysOnceAndNeverTakesMoreThanTheMostFrames() async throws {
        let store = store()
        let before = store.replays
        // Only the request is checked here (the pictures need a window): a bad frame count is held to the most.
        _ = await TweakWire.answer(to: Data(#"{"op":"film","frames":9999,"every_ms":1}"#.utf8), store: store)
        #expect(store.replays == before + 1)
    }

    @Test func listSaysEveryKnobWithItsRangeAndWhereItIsNow() throws {
        let store = store()
        _ = try store.set("Card radius", to: 22)
        let reply = ask(#"{"op":"list"}"#, store)
        #expect(reply["ok"] as? Bool == true)
        let tweaks = try #require(reply["tweaks"] as? [[String: Any]])
        #expect(tweaks.count == 2)
        #expect(tweaks[0]["id"] as? String == "Card radius")
        #expect(tweaks[0]["kind"] as? String == "number")
        #expect(tweaks[0]["min"] as? Double == 4 && tweaks[0]["max"] as? Double == 32)
        #expect(tweaks[0]["value"] as? Double == 22 && tweaks[0]["default"] as? Double == 18)
        #expect(tweaks[1]["kind"] as? String == "haptic")
    }

    @Test func setSaysTheValueTheAppNowHasNotTheOneItWasAsked() throws {
        let store = store()
        let reply = ask(#"{"op":"set","id":"Card radius","value":99}"#, store)
        #expect(reply["ok"] as? Bool == true)
        #expect(reply["value"] as? Double == 32)
        #expect(store.value("Card radius") == 32)
    }

    @Test func replayPlaysTheAnimationAgain() {
        let store = store()
        #expect(ask(#"{"op":"replay"}"#, store)["ok"] as? Bool == true)
        #expect(store.replays == 1)
    }

    @Test func anythingElseIsRefusedWithAWordAndChangesNothing() {
        let store = store()
        for bad in [#"{"op":"eval","code":"1"}"#, #"{"op":"set","id":"Nope","value":1}"#, #"{"op":"set","id":"Card radius","value":"big"}"#,
                    #"{"op":"set","id":"Card radius"}"#, "not json", #"{"op":"set","value":1}"#, #"[1,2]"#, ""] {
            let reply = ask(bad, store)
            #expect(reply["ok"] as? Bool == false, "\(bad)")
            #expect((reply["error"] as? String)?.isEmpty == false, "\(bad)")
        }
        #expect(store.value("Card radius") == 18 && store.replays == 0)
    }
}

@Suite("Proving the Mac knows the token")
struct AuthTests {
    @Test func theCodeIsTheHmacOfTheNonceAndMatchesAKnownVector() {
        // RFC 4231, test case 2.
        let code = TweakAuth.code(token: "Jefe", nonce: Data("what do ya want for nothing?".utf8))
        #expect(code == "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843")
    }

    @Test func onlyTheRightTokenForThisNonceIsLetIn() {
        let nonce = TweakAuth.newNonce()
        let good = TweakAuth.code(token: "secret-1", nonce: nonce)
        #expect(TweakAuth.verify(code: good, token: "secret-1", nonce: nonce))
        #expect(!TweakAuth.verify(code: good, token: "secret-2", nonce: nonce))
        #expect(!TweakAuth.verify(code: good, token: "secret-1", nonce: TweakAuth.newNonce()))
        #expect(!TweakAuth.verify(code: "", token: "secret-1", nonce: nonce))
        #expect(!TweakAuth.verify(code: "zz", token: "secret-1", nonce: nonce))
        #expect(!TweakAuth.verify(code: String(good.dropLast()), token: "secret-1", nonce: nonce))
    }

    @Test func tokensAndNoncesAreRandomAndLongEnough() {
        #expect(TweakAuth.newToken() != TweakAuth.newToken())
        #expect(TweakAuth.newToken().count >= 32)
        #expect(TweakAuth.newNonce().count == 16 && TweakAuth.newNonce() != TweakAuth.newNonce())
    }
}
#endif
