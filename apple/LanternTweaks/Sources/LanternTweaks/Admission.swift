#if DEBUG
import Foundation
import Network

/// Who the listener lets in, kept apart from the network so it can be tested: how many connections are open and whether each has
/// signed in, and who has been giving wrong proofs. Nothing here waits or sleeps; the caller says what time it is.
///
/// Three rules:
/// - A silent connection never keeps anyone out: when the listener is full, the oldest connection that has not signed in is dropped
///   to make room, and one address may hold only a few such connections (its newest replaces its oldest).
/// - Wrong proofs are counted per address, over a window of time. Past the limit that address is turned away until the old ones
///   age out; a mistake once in a while never adds up, and one bad neighbour never shuts everyone else out.
/// - The memory of who failed is bounded.
struct Admission {
    struct Limits: Sendable {
        var connectionsMax = 4
        var unauthenticatedPerAddress = 2
        var failuresMax = 5
        var window: TimeInterval = 60
        var addressesMax = 256
    }

    enum Verdict: Equatable {
        /// Let it in, dropping connection `evict` first if there is one.
        case admit(evict: Int?)
        case refuse
    }

    private struct Slot {
        let address: String
        let opened: Date
        var signedIn = false
    }

    /// Who an address is, for counting: an IPv4 address that came in IPv6 dress (`::ffff:10.0.0.5`) is the IPv4 address, an IPv6 host
    /// is its /64 (the rest of the address is the machine's own to change at will), and the interface it came in on is dropped.
    static func key(for text: String) -> String {
        let bare = text.split(separator: "%").first.map(String.init) ?? text
        if let v4 = IPv4Address(bare) { return "\(v4)" }
        if let v6 = IPv6Address(bare) {
            if v6.isIPv4Mapped, let mapped = v6.asIPv4 { return "\(mapped)" }
            return v6.rawValue.prefix(8).map { String(format: "%02x", $0) }.joined() + "/64"
        }
        return bare
    }

    let limits: Limits
    private var slots: [Int: Slot] = [:]
    private var failures: [String: [Date]] = [:]

    init(limits: Limits = .init()) { self.limits = limits }

    var openCount: Int { slots.count }
    var rememberedAddresses: Int { failures.count }

    func isBlocked(_ address: String, at now: Date) -> Bool {
        (failures[address] ?? []).filter { now.timeIntervalSince($0) < limits.window }.count >= limits.failuresMax
    }

    mutating func admit(_ id: Int, from address: String, at now: Date) -> Verdict {
        if isBlocked(address, at: now) { return .refuse }
        func oldest(_ keep: (Slot) -> Bool) -> Int? {
            slots.filter { !$0.value.signedIn && keep($0.value) }.min { $0.value.opened < $1.value.opened }?.key
        }
        var evict: Int?
        if slots.values.filter({ !$0.signedIn && $0.address == address }).count >= limits.unauthenticatedPerAddress {
            evict = oldest { $0.address == address }
        } else if slots.count >= limits.connectionsMax {
            guard let victim = oldest({ _ in true }) else { return .refuse }
            evict = victim
        }
        if let evict { slots[evict] = nil }
        slots[id] = Slot(address: address, opened: now)
        return .admit(evict: evict)
    }

    mutating func signedIn(_ id: Int) { slots[id]?.signedIn = true }

    mutating func close(_ id: Int) { slots[id] = nil }

    mutating func failed(from address: String, at now: Date) {
        var recent = (failures[address] ?? []).filter { now.timeIntervalSince($0) < limits.window }
        recent.append(now)
        failures[address] = recent
        // Bounded: when too many addresses are remembered, the ones that failed longest ago are forgotten first.
        while failures.count > limits.addressesMax, let stale = failures.min(by: { ($0.value.last ?? .distantPast) < ($1.value.last ?? .distantPast) })?.key {
            failures[stale] = nil
        }
    }
}
#endif
