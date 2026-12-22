import Testing
import LanternTweaks
import SwiftUI

/// What an app gets from the package in every configuration. In a Release build (`swift test -c release`) these are the whole
/// story: knobs are their defaults, nothing listens, nothing is advertised.
@MainActor
@Suite("The public side")
struct PublicTests {
    @Test func aKnobReadsItsDefault() {
        #expect(Tweaks.number("Public radius", default: 18, in: 4...32) == 18)
        #expect(Tweaks.haptic("Public haptic", default: 0.5, in: 0.1...1) == 0.5)
    }

    @Test func aTaggedViewStillBuilds() {
        _ = Text("Ring").lanternTag("Ring")
    }

    #if !DEBUG
    @Test func aReleaseBuildOpensNoPortAndHasNoToken() {
        #expect(Tweaks.isLive == false)
        Tweaks.start()
        #expect(Tweaks.listeningPort == nil)
        #expect(Tweaks.pairingToken == nil)
        #expect(Tweaks.replayCount == 0)
        Tweaks.playHaptic()
    }
    #else
    @Test func aDebugBuildIsLive() {
        #expect(Tweaks.isLive)
    }
    #endif
}
