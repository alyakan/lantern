import LanternView
import SwiftUI
import UIKit

// Words in the chat that can be selected where they are, as in Messages or Notes: a long press or a double-tap starts iOS's
// own selection, with its handles and its menu (Copy, Look Up, Share…), plus Copy Message for the whole message as written.
// SwiftUI's Text can't do this on iOS (its selection only ever copies a whole text), so these are read-only UITextViews.

extension NSAttributedString.Key {
    /// What a character is copied as, when it isn't itself: "" for spacing that is only drawn (the thin spaces padding inline
    /// code, a list's leading tab), " " for the tab after a list's marker, a checkbox's mark for its picture.
    static let copyAs = NSAttributedString.Key("lantern.copyAs")
}

/// Read-only text the reader can select part of.
struct SelectableText: UIViewRepresentable {
    let text: NSAttributedString
    /// The whole message as it was written, for the selection menu's Copy Message (nil: no such item).
    var message: String?
    var messageTitle = "Copy Message"
    /// VoiceOver gets that item as an action too (a card's words, which have no menu of their own to it).
    var spoken = false
    /// What VoiceOver calls the words ("Command"), read before them. Set on the text view itself, so its actions stay with it.
    var name: String?
    /// Hug the words (a bubble) rather than take the width offered (a reply).
    var hug = false
    /// Lay out on one line per line of the text, as wide as its longest line (code that scrolls sideways).
    var noWrap = false
    #if DEBUG
        /// `-fixture chat -at select`: these words are shown selected, with the menu up.
        var debugSelect: String?
    #endif

    func makeUIView(context: Context) -> ChatTextView {
        let view = ChatTextView(usingTextLayoutManager: true)
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        // Links keep the colour and underline the words give them, rather than iOS's blue.
        view.linkTextAttributes = [:]
        view.dataDetectorTypes = []
        view.delegate = context.coordinator
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultHigh, for: .vertical)
        if noWrap {
            view.textContainer.widthTracksTextView = false
            view.textContainer.size = CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        }
        return view
    }

    func updateUIView(_ view: ChatTextView, context: Context) {
        context.coordinator.parent = self
        if let name { view.accessibilityLabel = name }
        if spoken {
            view.accessibilityCustomActions = message.map { whole in
                [UIAccessibilityCustomAction(name: messageTitle) { _ in
                    UIPasteboard.general.string = whole
                    return true
                }]
            }
        }
        // Setting the same words again would drop a selection the reader is making (a reply that is still coming changes).
        if !view.attributedText.isEqual(to: text) { view.attributedText = text }
        let open = context.environment.openURL
        view.openURL = { open($0) }
        #if DEBUG
            if let debugSelect, !context.coordinator.debugShown {
                context.coordinator.debugShown = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { view.debugSelect(debugSelect) }
            }
        #endif
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView view: ChatTextView, context: Context) -> CGSize? {
        if noWrap {
            let r = text.boundingRect(with: CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
            return CGSize(width: ceil(r.width) + 1, height: ceil(r.height))
        }
        let width = proposal.width.map { $0.isFinite ? $0 : 10000 } ?? 10000
        var fit = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        if hug {
            let r = text.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
            fit.width = min(width, ceil(r.width) + 1)
        } else {
            fit.width = width
        }
        return fit
    }

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: SelectableText
        #if DEBUG
            var debugShown = false
        #endif

        init(parent: SelectableText) { self.parent = parent }

        /// A tap on a link opens it through SwiftUI's openURL, so a file's link opens its change as it did before.
        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            guard case let .link(url) = textItem.content else { return defaultAction }
            let open = (textView as? ChatTextView)?.openURL
            return UIAction { _ in open?(url) }
        }

        /// The selection's menu: iOS's own, with Copy Message after Copy.
        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard let message = parent.message else { return nil }
            let copyMessage = UIAction(title: parent.messageTitle, image: UIImage(systemName: "doc.on.doc")) { _ in
                UIPasteboard.general.string = message
                textView.selectedTextRange = nil
            }
            var items = suggestedActions
            items.insert(UIMenu(options: .displayInline, children: [copyMessage]), at: min(1, items.count))
            return UIMenu(children: items)
        }
    }
}

/// The text view under SelectableText: copies plain words (without the spacing that is only drawn), and tells the chat's
/// tap-to-hide-the-keyboard that a tap on it isn't one to end its selection with.
final class ChatTextView: UITextView {
    var openURL: ((URL) -> Void)?

    /// The text view a touch last landed on, and when: a double-tap that selects a word must not be undone by the chat's
    /// own tap putting the keyboard away (which takes the selection with it).
    static weak var lastTouched: ChatTextView?
    static var lastTouchedAt: CFTimeInterval = 0

    /// Whether a tap the chat just saw landed on the text view holding a selection (so it shouldn't resign it).
    static var tapIsOnSelection: Bool {
        guard let view = lastTouched, view.isFirstResponder else { return false }
        return CACurrentMediaTime() - lastTouchedAt < 0.6
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        if hit != nil, event?.type == .touches {
            ChatTextView.lastTouched = self
            ChatTextView.lastTouchedAt = CACurrentMediaTime()
        }
        return hit
    }

    override func copy(_ sender: Any?) {
        let range = selectedRange
        guard range.length > 0 else { return super.copy(sender) }
        UIPasteboard.general.string = copiedText(attributedText, range)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // A selection made, then scrolled off: it doesn't come back selected.
        if window == nil, isFirstResponder { resignFirstResponder() }
    }

    #if DEBUG
        func debugSelect(_ words: String) {
            let range = (attributedText.string as NSString).range(of: words)
            guard range.location != NSNotFound else { return }
            // Scrolled to, so the screenshot has it in the middle of the screen.
            var parent = superview
            while let p = parent, !(p is UIScrollView) { parent = p.superview }
            if let scroll = parent as? UIScrollView {
                let frame = convert(bounds, to: scroll)
                let y = min(max(frame.minY - scroll.bounds.height / 3, -scroll.adjustedContentInset.top), scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)
                scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: y), animated: false)
                layoutIfNeeded()
            }
            _ = becomeFirstResponder()
            selectedRange = range
            guard let start = position(from: beginningOfDocument, offset: range.location) else { return }
            let caret = caretRect(for: start)
            let point = CGPoint(x: caret.midX + 60, y: caret.minY)
            // The menu a long press brings up (no tapping in a simulator run from a script): its items as the text view builds them.
            let menu = UIEditMenuInteraction(delegate: debugMenu)
            debugMenu.range = range
            addInteraction(menu)
            menu.presentEditMenu(with: UIEditMenuConfiguration(identifier: nil, sourcePoint: point))
        }

        private lazy var debugMenu = DebugMenu(view: self)

        final class DebugMenu: NSObject, UIEditMenuInteractionDelegate {
            weak var view: ChatTextView?
            var range = NSRange()
            init(view: ChatTextView) { self.view = view }

            func editMenuInteraction(_ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration, suggestedActions: [UIMenuElement]) -> UIMenu? {
                guard let view else { return nil }
                return view.delegate?.textView?(view, editMenuForTextIn: range, suggestedActions: suggestedActions) ?? UIMenu(children: suggestedActions)
            }
        }
    #endif
}

/// The words of a range as they read: what is only drawn left out, line breaks as line breaks.
func copiedText(_ text: NSAttributedString, _ range: NSRange) -> String {
    var out = ""
    let string = text.string as NSString
    text.enumerateAttribute(.copyAs, in: range) { value, run, _ in
        if let replacement = value as? String {
            out += replacement
        } else {
            out += string.substring(with: run)
        }
    }
    return out.replacingOccurrences(of: "\u{2028}", with: "\n").replacingOccurrences(of: "\u{FFFC}", with: "")
}
