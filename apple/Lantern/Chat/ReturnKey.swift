import UIKit

/// Lets the message box take Return, and Backspace, before its field acts on it.
///
/// SwiftUI's vertical `TextField` leaves itself when a hardware keyboard's Return comes up, whatever `onKeyPress` answered,
/// and nothing it offers stops that. Taking the field back afterwards loses what is typed in between and puts the cursor
/// behind newer letters. So the field's text view is asked first: that one view becomes an instance of a subclass of its
/// own class (as key-value observing does it), which hands Return to the box, and passes on whatever the box has no use for.
/// The box's edit is then made inside the key press itself, so the next key lands after it however fast it comes. Were
/// SwiftUI to stop going through these calls, Return would do what it did before; nothing else depends on them.
/// Backspace is taken the same way: a field says nothing of one that has no letter to take away.
@MainActor enum ReturnKey {
    /// `take` answers true when it made Return's edit itself, `back` when it made Backspace's. Set again each time the box
    /// looks its view up, so they are always the newest ones.
    static func ask(_ view: UITextView, take: @escaping () -> Bool, back: @escaping () -> Bool) {
        objc_setAssociatedObject(view, &takeKey, Take(take), .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        objc_setAssociatedObject(view, &backKey, Take(back), .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        guard let base: AnyClass = object_getClass(view) else { return }
        let name = NSStringFromClass(base)
        guard !name.hasSuffix(suffix), let made = NSClassFromString(name + suffix) ?? subclass(of: base, named: name + suffix) else { return }
        object_setClass(view, made)
    }

    private static let suffix = "_LanternReturn"
    nonisolated(unsafe) private static var takeKey: UInt8 = 0
    nonisolated(unsafe) private static var backKey: UInt8 = 0
    /// The Return presses the box took: their release must not reach the field either, which acts on it.
    nonisolated(unsafe) private static var takenKey: UInt8 = 0

    private final class Take {
        let run: () -> Bool
        init(_ run: @escaping () -> Bool) { self.run = run }
    }

    private static func taken(_ view: UIView, _ key: UnsafeRawPointer) -> Bool {
        guard let take = objc_getAssociatedObject(view, key) as? Take else { return false }
        // Running it sets the next one in its place.
        return withExtendedLifetime(take) { take.run() }
    }

    /// Return or Enter with nothing held: with a modifier it is some other command.
    private static func isReturn(_ press: UIPress) -> Bool {
        guard let key = press.key, key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter else { return false }
        return key.modifierFlags.isDisjoint(with: [.command, .shift, .alternate, .control])
    }

    private static func subclass(of base: AnyClass, named name: String) -> AnyClass? {
        guard let made: AnyClass = objc_allocateClassPair(base, name, 0) else { return nil }
        typealias Press = @convention(c) (UIView, Selector, NSSet, UIPressesEvent?) -> Void
        // A hardware key: pressed, then released (or cancelled).
        let selectors = [#selector(UIResponder.pressesBegan(_:with:)), #selector(UIResponder.pressesEnded(_:with:)), #selector(UIResponder.pressesCancelled(_:with:))]
        for selector in selectors {
            guard let method = class_getInstanceMethod(base, selector) else { continue }
            let original = unsafeBitCast(method_getImplementation(method), to: Press.self)
            let began = selector == selectors[0]
            let block: @convention(block) (UIView, NSSet, UIPressesEvent?) -> Void = { view, presses, event in
                MainActor.assumeIsolated {
                    let all = presses as? Set<UIPress> ?? []
                    var held = objc_getAssociatedObject(view, &takenKey) as? Set<UIPress> ?? []
                    var rest = all
                    if began {
                        for press in all where isReturn(press) && taken(view, &takeKey) {
                            held.insert(press)
                            rest.remove(press)
                        }
                    } else {
                        rest.subtract(held)
                        held.subtract(all)
                    }
                    objc_setAssociatedObject(view, &takenKey, held, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
                    if !rest.isEmpty { original(view, selector, rest as NSSet, event) }
                }
            }
            class_addMethod(made, selector, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        }
        // The keyboard on the screen types its Return as text.
        typealias Insert = @convention(c) (UIView, Selector, NSString) -> Void
        let insert = #selector(UITextView.insertText(_:))
        if let method = class_getInstanceMethod(base, insert) {
            let original = unsafeBitCast(method_getImplementation(method), to: Insert.self)
            let block: @convention(block) (UIView, NSString) -> Void = { view, text in
                MainActor.assumeIsolated {
                    if text == "\n", taken(view, &takeKey) { return }
                    original(view, insert, text)
                }
            }
            class_addMethod(made, insert, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        }
        // Backspace, from either keyboard.
        typealias Delete = @convention(c) (UIView, Selector) -> Void
        let delete = #selector(UITextView.deleteBackward)
        if let method = class_getInstanceMethod(base, delete) {
            let original = unsafeBitCast(method_getImplementation(method), to: Delete.self)
            let block: @convention(block) (UIView) -> Void = { view in
                MainActor.assumeIsolated {
                    if taken(view, &backKey) { return }
                    original(view, delete)
                }
            }
            class_addMethod(made, delete, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        }
        objc_registerClassPair(made)
        return made
    }
}
