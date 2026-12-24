import LanternView
import SwiftUI
import UIKit

// Copying from a question or approval card: its words are selected where they are (SelectableText), or touched and held for
// a menu that copies that part or the whole card (LanternView's cardText). It only reads: nothing here answers a card. Never
// on anything that holds the swipe to allow or the buttons' own row, so a hold can't allow, deny or pick.

extension View {
    /// Touch and hold: each item copies its words (one with none is left out). VoiceOver gets the same as actions.
    /// `margin`: room around bare words in the lifted preview, which would else cut into them; nothing on screen moves.
    @ViewBuilder
    func copies(_ items: [(String, String)], margin: CGFloat = 0) -> some View {
        let items = items.filter { !$0.1.isEmpty }
        if items.isEmpty {
            self
        } else {
            padding(margin)
                .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 14, style: .continuous))
                .contextMenu {
                    ForEach(items, id: \.0) { item in
                        Button(item.0, systemImage: "doc.on.doc") { UIPasteboard.general.string = item.1 }
                    }
                }
                .accessibilityActions {
                    ForEach(items, id: \.0) { item in
                        Button(item.0) { UIPasteboard.general.string = item.1 }
                    }
                }
                .padding(-margin)
        }
    }
}

/// A card's words, whole, with iOS's own selection and Copy Card beside it.
struct CardWords: View {
    let text: String
    var style: UIFont.TextStyle = .body
    var weight: UIFont.Weight = .regular
    var mono = false
    var color: Color?
    /// The whole card as plain text (nil: these words are not a card's, as the terminal's).
    var card: String?
    /// What VoiceOver calls them ("Command").
    var name: String?
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let prose = ProseStyle(theme: theme, size: size)
        let font = mono ? prose.mono : UIFont.systemFont(ofSize: prose.font(style).pointSize, weight: weight)
        let words = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: UIColor(color ?? theme.ink)])
        SelectableText(text: words, message: card, messageTitle: "Copy Card", spoken: true, name: name)
    }
}
