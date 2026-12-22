#if DEBUG
import Foundation
import Testing
@testable import LanternTweaks

@Suite("A token you choose yourself")
struct TokenTests {
    @Test func aStrongOneIsTakenAsItIs() {
        let hex = String(repeating: "ab12", count: 8)          // 32 hex characters: 128 bits
        let base64 = "q83vEjRWeJq83vEjRWeJq83vEjRWeJ=="          // 32 base64 characters
        #expect(TweakAuth.chosenToken(hex) == hex)
        #expect(TweakAuth.chosenToken(base64) == base64)
        #expect(TweakAuth.chosenToken(TweakAuth.newToken()) != nil, "what Lantern makes itself is always strong enough")
    }

    @Test func aWeakOneIsRefusedSoALongWordCannotBeGuessed() {
        for weak in ["", "short", "0123456789abcdef", "correct horse battery staple", String(repeating: "a", count: 31), String(repeating: "a b", count: 20), "has\nnewline" + String(repeating: "a", count: 40)] {
            #expect(TweakAuth.chosenToken(weak) == nil, "\(weak)")
        }
    }
}
#endif
