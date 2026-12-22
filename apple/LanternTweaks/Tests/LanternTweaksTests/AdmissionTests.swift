#if DEBUG
import Foundation
import Testing
@testable import LanternTweaks

@Suite("Who the listener lets in")
struct AdmissionTests {
    private let t0 = Date(timeIntervalSince1970: 1_000_000)
    private func later(_ seconds: Double) -> Date { t0.addingTimeInterval(seconds) }

    private func table(_ edit: (inout Admission.Limits) -> Void = { _ in }) -> Admission {
        var limits = Admission.Limits()
        edit(&limits)
        return Admission(limits: limits)
    }

    @Test func aFullListenerDropsTheOldestConnectionThatNeverSignedInToMakeRoom() {
        var table = table { $0.connectionsMax = 3; $0.unauthenticatedPerAddress = 3 }
        #expect(table.admit(1, from: "a", at: t0) == .admit(evict: nil))
        #expect(table.admit(2, from: "b", at: later(1)) == .admit(evict: nil))
        #expect(table.admit(3, from: "c", at: later(2)) == .admit(evict: nil))
        table.signedIn(1)
        // 1 is signed in, so the oldest that has not is 2.
        #expect(table.admit(4, from: "d", at: later(3)) == .admit(evict: 2))
        #expect(table.openCount == 3)
    }

    @Test func aListenerFullOfSignedInConnectionsTurnsNewcomersAway() {
        var table = table { $0.connectionsMax = 2; $0.unauthenticatedPerAddress = 2 }
        _ = table.admit(1, from: "a", at: t0)
        _ = table.admit(2, from: "a", at: t0)
        table.signedIn(1)
        table.signedIn(2)
        #expect(table.admit(3, from: "b", at: later(1)) == .refuse)
        table.close(1)
        #expect(table.admit(3, from: "b", at: later(2)) == .admit(evict: nil))
    }

    @Test func oneAddressCannotHoldMoreThanItsShareOfSilentConnections() {
        var table = table { $0.connectionsMax = 4; $0.unauthenticatedPerAddress = 2 }
        _ = table.admit(1, from: "a", at: t0)
        _ = table.admit(2, from: "a", at: later(1))
        // A third silent one from the same address takes the place of that address's oldest, never of anyone else's.
        #expect(table.admit(3, from: "a", at: later(2)) == .admit(evict: 1))
        #expect(table.admit(4, from: "b", at: later(3)) == .admit(evict: nil))
        #expect(table.openCount == 3)
    }

    @Test func fiveWrongProofsFromOneAddressShutThatAddressOutForAWhileAndThenItIsLetBackIn() {
        var table = table { $0.failuresMax = 5; $0.window = 60 }
        for i in 0..<5 { table.failed(from: "a", at: later(Double(i))) }
        #expect(table.isBlocked("a", at: later(5)))
        #expect(!table.isBlocked("b", at: later(5)), "another address is not shut out")
        #expect(table.admit(1, from: "a", at: later(6)) == .refuse)
        // The oldest of the five ages out of the window: four are left, and it may try again.
        #expect(!table.isBlocked("a", at: later(61)))
        #expect(table.admit(1, from: "a", at: later(61)) == .admit(evict: nil))
    }

    @Test func wrongProofsSpreadOverTimeNeverAddUp() {
        var table = table { $0.failuresMax = 5; $0.window = 60 }
        for i in 0..<20 { table.failed(from: "a", at: later(Double(i) * 20)) }
        #expect(!table.isBlocked("a", at: later(400)))
    }

    @Test func anAddressIsKeyedSoThatChangingItsFormOrItsLowBitsDoesNotMakeANewOne() {
        // An IPv4 address that arrives in its IPv6 dress is the same address.
        #expect(Admission.key(for: "::ffff:10.0.0.5") == Admission.key(for: "10.0.0.5"))
        // An IPv6 host is one of a /64: the rest is the machine's to rotate.
        #expect(Admission.key(for: "2001:db8:1:2::1") == Admission.key(for: "2001:db8:1:2:aaaa:bbbb:cccc:dddd"))
        #expect(Admission.key(for: "2001:db8:1:2::1") != Admission.key(for: "2001:db8:1:3::1"))
        #expect(Admission.key(for: "10.0.0.5") != Admission.key(for: "10.0.0.6"))
        // The interface it came in on is not part of who it is.
        #expect(Admission.key(for: "fe80::1%en0") == Admission.key(for: "fe80::2%en1"))
        #expect(Admission.key(for: "::1") == Admission.key(for: "::2"))
        #expect(Admission.key(for: "not-an-address") == "not-an-address")
    }

    @Test func rotatingInsideASixtyFourDoesNotGetPastTheLimit() {
        var table = table { $0.failuresMax = 3 }
        for i in 0..<3 { table.failed(from: Admission.key(for: "2001:db8:1:2::\(i + 1)"), at: later(Double(i))) }
        #expect(table.isBlocked(Admission.key(for: "2001:db8:1:2:ffff::9"), at: later(4)))
        #expect(!table.isBlocked(Admission.key(for: "2001:db8:1:9::9"), at: later(4)))
    }

    @Test func theMemoryOfWhoFailedIsBounded() {
        var table = table { $0.addressesMax = 8 }
        for i in 0..<100 { table.failed(from: "host-\(i)", at: later(Double(i))) }
        #expect(table.rememberedAddresses <= 8)
    }
}
#endif
