#if DEBUG
import Foundation
import Testing
@testable import LanternTweaks

@Suite("A token you choose yourself")
struct TokenTests {
    @Test func aStrongOneIsTakenAsItIs() {
        let hex = String(repeating: "0123456789abcdef", count: 2)   // 32 hex characters: 128 bits
        let base64 = "q83vEjRWeJq83vEjRWeJq83vEjRWeJ=="          // base64 of 24 bytes
        #expect(TweakAuth.chosenToken(hex) == hex)
        #expect(TweakAuth.chosenToken(base64) == base64)
        #expect(TweakAuth.chosenToken(TweakAuth.newToken()) != nil, "what Lantern makes itself is always strong enough")
    }

    @Test func itMustBeRealHexOrRealBase64NotJustLongAndNotOneRepeatedCharacter() {
        // 32 characters of text that only look like hex or base64.
        #expect(TweakAuth.chosenToken(String(repeating: "a", count: 40)) == nil, "one character, however often")
        #expect(TweakAuth.chosenToken(String(repeating: "ab", count: 20)) == nil, "two characters")
        // 32 hex digits are 16 bytes; 16 are 8.
        #expect(TweakAuth.chosenToken("0123456789abcdef0123456789abcdef") != nil)
        #expect(TweakAuth.chosenToken("0123456789abcdef") == nil)
        // Base64 must decode to at least 16 bytes (22 characters without padding is enough, with or without `=`).
        #expect(TweakAuth.chosenToken("q83vEjRWeJq83vEjRWeJq8==") != nil)
        #expect(TweakAuth.chosenToken("q83vEjRWeJq83vEjRWe") == nil, "14 bytes")
        #expect(TweakAuth.chosenToken("not base64 at all!! not base64 at all!!") == nil)
    }

    @Test func aWeakOneIsRefusedSoALongWordCannotBeGuessed() {
        for weak in ["", "short", "0123456789abcdef", "correct horse battery staple", String(repeating: "a", count: 31), String(repeating: "a b", count: 20), "has\nnewline" + String(repeating: "a", count: 40)] {
            #expect(TweakAuth.chosenToken(weak) == nil, "\(weak)")
        }
    }
}
#endif
