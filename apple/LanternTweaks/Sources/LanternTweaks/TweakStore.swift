#if DEBUG
import Foundation
import Observation
#if canImport(UIKit)
    import UIKit
#endif

enum TweakError: Error, Equatable, CustomStringConvertible {
    case unknown(String)
    case notANumber

    var description: String {
        switch self {
        case .unknown(let id): "This app has no knob called \"\(id)\"."
        case .notANumber: "A knob takes a number."
        }
    }
}

enum TweakKind: String, Sendable {
    case number
    case haptic
}

/// One knob as the app declared it, and where it is now.
struct TweakEntry: Equatable, Sendable {
    let id: String
    let kind: TweakKind
    let min: Double
    let max: Double
    let defaultValue: Double
    var value: Double
}

/// The knobs an app has declared and the values Lantern has set. A value changes only through `set`, which clamps it to the range
/// the app declared, so nothing Lantern sends can put a knob outside what the app said it could take.
@MainActor
@Observable
final class TweakStore {
    static let shared = TweakStore()
    static let titleMax = 60
    static let knobMax = 64

    private struct Declared {
        let kind: TweakKind
        let range: ClosedRange<Double>
        let defaultValue: Double
    }

    @ObservationIgnored private var declared: [String: Declared] = [:]
    @ObservationIgnored private var order: [String] = []
    /// Only what Lantern changed. A knob not here is at its default. (Declaring a knob while a view draws must not touch anything
    /// a view watches, so a declaration only writes to the ignored storage above.)
    private(set) var overrides: [String: Double] = [:]
    private(set) var replays = 0
    @ObservationIgnored var onHaptic: (@MainActor (Double) -> Void)? = { Haptics.play($0) }

    /// Registers a knob (the first time it is read) and says where it is now.
    @discardableResult
    func declare(_ title: String, kind: TweakKind, default value: Double, in range: ClosedRange<Double>) -> Double {
        let id = Self.clean(title)
        if declared[id] == nil, order.count < Self.knobMax {
            let fallback = value.isFinite ? Swift.min(Swift.max(value, range.lowerBound), range.upperBound) : range.lowerBound
            declared[id] = Declared(kind: kind, range: range, defaultValue: fallback)
            order.append(id)
        }
        return self.value(id) ?? value
    }

    func value(_ id: String) -> Double? {
        guard let knob = declared[id] else { return nil }
        return overrides[id] ?? knob.defaultValue
    }

    /// Sets a knob and says what it now is (clamped to its range).
    @discardableResult
    func set(_ id: String, to wanted: Double) throws -> Double {
        guard let knob = declared[id] else { throw TweakError.unknown(id) }
        guard wanted.isFinite else { throw TweakError.notANumber }
        let clamped = Swift.min(Swift.max(wanted, knob.range.lowerBound), knob.range.upperBound)
        let before = value(id)
        if before != clamped {
            overrides[id] = clamped
            if knob.kind == .haptic { onHaptic?(clamped) }
        }
        return clamped
    }

    func replay() { replays += 1 }

    var entries: [TweakEntry] {
        order.compactMap { id in
            guard let knob = declared[id], let now = value(id) else { return nil }
            return TweakEntry(id: id, kind: knob.kind, min: knob.range.lowerBound, max: knob.range.upperBound, defaultValue: knob.defaultValue, value: now)
        }
    }

    func playHaptic() {
        guard let id = order.first(where: { declared[$0]?.kind == .haptic }), let strength = value(id) else { return }
        onHaptic?(strength)
    }

    /// A knob's name: one short line.
    static func clean(_ title: String) -> String {
        let flat = String(title.map { $0.isNewline || $0.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) ? " " : $0 })
        return String(flat.trimmingCharacters(in: .whitespaces).prefix(titleMax))
    }
}

enum Haptics {
    @MainActor
    static func play(_ strength: Double) {
        #if canImport(UIKit) && !os(macOS)
            UIImpactFeedbackGenerator(style: .rigid).impactOccurred(intensity: CGFloat(Swift.min(Swift.max(strength, 0), 1)))
        #endif
    }
}
#endif
