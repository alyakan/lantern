import SwiftUI

// What an app uses. In a Debug build every call here reaches the store and the server behind it (TweakStore.swift,
// Server.swift, both wholly inside `#if DEBUG`). In any other build these are shims: a knob is its default, `start()` does
// nothing, and the package contains no listener, no Bonjour service and no token.

public enum Tweaks {
    /// Whether this build can be tuned from Lantern at all (a Debug build).
    public static var isLive: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }

    /// A number you want a slider for. `title` is what it is called in Lantern and what it is looked up by. Reading it in a view's
    /// body is enough: the view is redrawn when the value changes.
    @MainActor
    public static func number(_ title: String, default value: Double, in range: ClosedRange<Double>) -> Double {
        #if DEBUG
            TweakStore.shared.declare(title, kind: .number, default: value, in: range)
        #else
            value
        #endif
    }

    /// How hard a haptic should be (0.1 to 1 by default). Lantern changing it buzzes the device once at the new strength, so you feel it.
    @MainActor
    public static func haptic(_ title: String = "Haptic strength", default value: Double = 0.6, in range: ClosedRange<Double> = 0.1...1) -> Double {
        #if DEBUG
            TweakStore.shared.declare(title, kind: .haptic, default: value, in: range)
        #else
            value
        #endif
    }

    /// Buzzes once at the current strength of the haptic knob, for the moment your app would (a tap, a replay).
    @MainActor
    public static func playHaptic() {
        #if DEBUG
            TweakStore.shared.playHaptic()
        #endif
    }

    /// How many times Replay was pressed in Lantern. See `View.onTweakReplay`.
    @MainActor
    public static var replayCount: Int {
        #if DEBUG
            TweakStore.shared.replays
        #else
            0
        #endif
    }

    /// Starts listening for Lantern (Debug builds only; call it once when the app launches). Safe to call again.
    @MainActor
    public static func start() {
        #if DEBUG
            TweakHost.shared.start()
        #endif
    }

    /// The port Lantern connects to, once listening.
    @MainActor
    public static var listeningPort: Int? {
        #if DEBUG
            TweakHost.shared.port.map(Int.init)
        #else
            nil
        #endif
    }

    /// The token that proves a Mac may tune this app. On the Simulator it is handed to Lantern in a file only you can read; on a
    /// device you give it to Lantern yourself (it is printed to the console once at launch, and shown here for an About screen).
    @MainActor
    public static var pairingToken: String? {
        #if DEBUG
            TweakHost.shared.token
        #else
            nil
        #endif
    }
}

/// `@Tweak("Card radius", default: 18, in: 4...32) var radius: Double` is `Tweaks.number("Card radius", ...)` read at every use.
@MainActor
@propertyWrapper
public struct Tweak {
    private let title: String
    private let value: Double
    private let range: ClosedRange<Double>

    public init(_ title: String, default value: Double, in range: ClosedRange<Double>) {
        self.title = title
        self.value = value
        self.range = range
    }

    public var wrappedValue: Double { Tweaks.number(title, default: value, in: range) }
}

public extension View {
    /// Runs `action` each time Replay is pressed in Lantern: play the animation again from its start.
    @ViewBuilder
    func onTweakReplay(perform action: @escaping @MainActor () -> Void) -> some View {
        #if DEBUG
            modifier(ReplayModifier(action: action))
        #else
            self
        #endif
    }
}

#if DEBUG
    private struct ReplayModifier: ViewModifier {
        let action: @MainActor () -> Void

        func body(content: Content) -> some View {
            content.onChange(of: TweakStore.shared.replays) { _, _ in action() }
        }
    }
#endif
