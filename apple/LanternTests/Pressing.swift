import Testing
import UIKit

/// The button with this label under `window`, found as VoiceOver finds it. Accessibility has to be on (`AccessibilityForTests`).
@MainActor
func button(_ label: String, in window: UIWindow) -> NSObject? {
    buttons(in: window).first { $0.accessibilityLabel == label }
}

/// Every button under `window` that VoiceOver would reach.
@MainActor
func buttons(in window: UIWindow) -> [NSObject] {
    var found: [NSObject] = []
    func look(_ node: NSObject) {
        if node.accessibilityTraits.contains(.button), node.accessibilityLabel != nil { found.append(node) }
        var inside: [Any] = node.accessibilityElements ?? []
        if inside.isEmpty, let view = node as? UIView { inside = view.subviews }
        for case let child as NSObject in inside { look(child) }
    }
    look(window)
    return found
}

/// Presses the button with this label, as VoiceOver would.
@MainActor
func press(_ label: String, in window: UIWindow, at place: SourceLocation = #_sourceLocation) throws {
    let others = buttons(in: window).compactMap(\.accessibilityLabel)
    let state = AccessibilityForTests.isOn ? "on" : "off"
    let found = try #require(button(label, in: window), "No button “\(label)” to press. Buttons found: \(others). Accessibility is \(state).", sourceLocation: place)
    try #require(found.accessibilityActivate(), "The button “\(label)” was found but didn't take the press.", sourceLocation: place)
}

/// SwiftUI builds its accessibility tree, which is how a test presses its buttons, only while accessibility is on. A simulator
/// that a UI tool has been used on keeps it on; a new one (CI's) has never had it. So the tests switch it on themselves, with
/// the switch in libAccessibility (private, and only ever in the test bundle), and put it back as it was.
@MainActor
enum AccessibilityForTests {
    private typealias Read = @convention(c) () -> Int32
    private typealias Write = @convention(c) (Int32) -> Void
    private static let library = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW)
    private static let read = dlsym(library, "_AXSAutomationEnabled").map { unsafeBitCast($0, to: Read.self) }
    private static let write = dlsym(library, "_AXSSetAutomationEnabled").map { unsafeBitCast($0, to: Write.self) }
    /// The tests that want it now: they can overlap, and the first one's "as it was" is the only true one.
    private static var users = 0
    private static var before: Int32 = 0

    static var isOn: Bool { (read?() ?? 0) != 0 }

    static func on() throws {
        let read = try #require(read, "libAccessibility has no _AXSAutomationEnabled")
        let write = try #require(write, "libAccessibility has no _AXSSetAutomationEnabled")
        if users == 0 {
            before = read()
            write(1)
        }
        users += 1
    }

    static func restore() {
        users -= 1
        if users == 0 { write?(before) }
    }
}
