#if DEBUG
import Foundation
import Observation
import Testing
@testable import LanternTweaks

@MainActor
@Suite("The tweak store")
struct StoreTests {
    @Test func aKnobReadsItsDefaultUntilItIsSet() throws {
        let store = TweakStore()
        #expect(store.declare("Card radius", kind: .number, default: 18, in: 4...32) == 18)
        #expect(try store.set("Card radius", to: 24) == 24)
        #expect(store.value("Card radius") == 24)
        // Declaring it again (the view's body runs again) doesn't reset it.
        #expect(store.declare("Card radius", kind: .number, default: 18, in: 4...32) == 24)
    }

    @Test func aValueOutsideTheRangeIsClampedAndTheClampedValueIsWhatComesBack() throws {
        let store = TweakStore()
        _ = store.declare("Card radius", kind: .number, default: 18, in: 4...32)
        #expect(try store.set("Card radius", to: 400) == 32)
        #expect(try store.set("Card radius", to: -5) == 4)
    }

    @Test func aKnobThatWasNeverDeclaredIsRefusedAndNeitherIsAValueThatIsNotANumber() {
        let store = TweakStore()
        _ = store.declare("Card radius", kind: .number, default: 18, in: 4...32)
        #expect(throws: TweakError.unknown("Card colour")) { try store.set("Card colour", to: 3) }
        #expect(throws: TweakError.notANumber) { try store.set("Card radius", to: .nan) }
        #expect(throws: TweakError.notANumber) { try store.set("Card radius", to: .infinity) }
        #expect(store.value("Card radius") == 18)
    }

    @Test func aViewReadingAKnobIsToldWhenItChanges() throws {
        let store = TweakStore()
        _ = store.declare("Card radius", kind: .number, default: 18, in: 4...32)
        let told = Once()
        withObservationTracking { _ = store.value("Card radius") } onChange: { _ = told.take() }
        _ = try store.set("Card radius", to: 20)
        #expect(told.take() == false, "onChange already fired")
    }

    @Test func replayCountsUpSoAViewCanPlayItsAnimationAgain() {
        let store = TweakStore()
        #expect(store.replays == 0)
        store.replay()
        store.replay()
        #expect(store.replays == 2)
    }

    @Test func aHapticKnobBuzzesAtItsNewStrengthWhenItChangesAndNotWhenItDoesNot() throws {
        let store = TweakStore()
        var buzzes: [Double] = []
        store.onHaptic = { buzzes.append($0) }
        _ = store.declare("Haptic strength", kind: .haptic, default: 0.6, in: 0.1...1)
        _ = try store.set("Haptic strength", to: 0.9)
        _ = try store.set("Haptic strength", to: 0.9)
        _ = try store.set("Haptic strength", to: 5)
        #expect(buzzes == [0.9, 1.0])
    }

    @Test func listsTheKnobsInTheOrderTheyWereDeclared() {
        let store = TweakStore()
        _ = store.declare("Padding", kind: .number, default: 16, in: 8...28)
        _ = store.declare("Card radius", kind: .number, default: 18, in: 4...32)
        #expect(store.entries.map(\.id) == ["Padding", "Card radius"])
        #expect(store.entries.map(\.value) == [16, 18])
    }

    @Test func aKnobWhoseRangeIsBackwardsOrEmptyStillMakesAUsableRange() throws {
        let store = TweakStore()
        _ = store.declare("Odd", kind: .number, default: 5, in: 5...5)
        #expect(try store.set("Odd", to: 9) == 5)
    }

    @Test func theTitleIsWhatTheKnobIsCalledEverywhereAndItsLengthIsKeptShort() {
        let store = TweakStore()
        let long = String(repeating: "x", count: 500)
        _ = store.declare(long, kind: .number, default: 1, in: 0...2)
        #expect(store.entries.first?.id.count == TweakStore.titleMax)
    }

    @Test func atMostSixtyFourKnobsAreKept() {
        let store = TweakStore()
        for i in 0..<100 { _ = store.declare("k\(i)", kind: .number, default: 1, in: 0...2) }
        #expect(store.entries.count == TweakStore.knobMax)
    }
}
#endif
