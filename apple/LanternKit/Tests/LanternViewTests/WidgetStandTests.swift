@testable import LanternView
import Foundation
import Testing

@Suite("How a widget's card stands")
struct WidgetStandTests {
    @Test func whileItIsWrittenItHoldsOneHeightWhateverIsKnown() {
        #expect(WidgetStand(written: false, known: 0).height == WidgetStand.unknown)
        #expect(WidgetStand(written: false, known: 412).height == WidgetStand.unknown)
    }

    @Test func oneWrittenToItsEndStandsAsTallAsItIsKnownTo() {
        #expect(WidgetStand(written: true, known: 412).height == 412)
        #expect(WidgetStand(written: true, known: 0).height == WidgetStand.unknown)
    }

    @Test func heightsAreRememberedTheLatestFew() {
        var heights = WidgetHeights(limit: 2)
        heights.keep(100, for: "a")
        heights.keep(200, for: "b")
        heights.keep(150, for: "a")
        heights.keep(300, for: "c")
        #expect(heights.height(for: "a") == 150)
        #expect(heights.height(for: "b") == nil, "the one kept longest ago makes room")
        #expect(heights.height(for: "c") == 300)
    }

    @Test func aStoredCountThatMakesNoSenseIsNoTrouble() throws {
        var heights = try JSONDecoder().decode(WidgetHeights.self, from: Data(#"{"limit":-1,"keys":[],"heights":{}}"#.utf8))
        heights.keep(10, for: "a")
        #expect(heights.height(for: "a") == nil)
    }
}
