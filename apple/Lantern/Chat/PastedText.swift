import LanternView
import SwiftUI
import UIKit

/// What the reading sheet opens: a paste's text, with an id so the sheet can take it — String is not Identifiable, and two
/// pastes can hold the same text.
struct PastedRead: Identifiable {
    let id = UUID()
    let text: String
    var title = "Pasted text"
}

/// A long paste held above the message box: its first lines as a preview, a PASTED tag under them, and a way to read it all
/// or take it off. Tapping the card opens all of it (PastedSheet); the × takes it off. The card is one button; the × is an
/// overlay on it, not a button inside its label, so VoiceOver can reach both and a tap goes to the one it means.
struct PasteCard: View {
    let text: String
    /// Which paste it is (1st, 2nd…), so VoiceOver can say which one.
    let at: Int
    let open: () -> Void
    let remove: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 6) {
                Text(previewOf(text, lines: 2))
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.ink2)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.trailing, 24)
                Spacer(minLength: 0)
                Text("PASTED")
                    .font(.lantern(.caption).weight(.bold))
                    .foregroundStyle(theme.muted)
                    // One line at any text size: broken in two, its outline became a circle.
                    .lineLimit(1)
                    .minimumScaleFactor(0.4)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .overlay(Capsule().strokeBorder(theme.muted, lineWidth: 1))
            }
            .frame(minWidth: 130, maxWidth: 130, minHeight: 68, alignment: .topLeading)
        }
        .buttonStyle(.plain)
        .padding(10)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        .accessibilityLabel("Pasted text \(at), \(sizeOf(text))")
        .accessibilityHint("Opens all of it")
        .overlay(alignment: .topTrailing) {
            Button(action: remove) {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(theme.ink)
                    .frame(width: 22, height: 22)
                    .background(theme.raised, in: Circle())
                    .frame(width: 44, height: 44, alignment: .topTrailing)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove pasted text \(at)")
        }
    }
}

/// The blocks held above the message box: pasted code as code cards (stacked), long pastes as paste cards (a row you scroll
/// sideways). Shared by the composer and the New chat sheet so both show them the same way; it owns the reading sheet, so
/// neither copies it.
struct HeldCards: View {
    @Binding var held: [String]
    /// The horizontal inset the cards sit at, matching the field's own padding where they are shown.
    let inset: CGFloat
    @State private var reading: PastedRead?

    /// The held that are fenced code blocks (Add code's own): code cards, stacked.
    private var codeHeld: [(offset: Int, element: String)] {
        held.enumerated().filter { unfenced($0.element) != nil }
    }
    /// The held that are not code: paste cards, in a row.
    private var pasteHeld: [(offset: Int, element: String)] {
        held.enumerated().filter { unfenced($0.element) == nil }
    }

    var body: some View {
        VStack(spacing: 0) {
            if !codeHeld.isEmpty {
                VStack(spacing: 6) {
                    ForEach(codeHeld, id: \.offset) { i, block in
                        CodeCard(block: block) { held.remove(at: i) }
                    }
                }
                .padding(.horizontal, inset)
                .padding(.top, 10)
                .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            if !pasteHeld.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(Array(pasteHeld.enumerated()), id: \.element.offset) { pos, pair in
                            PasteCard(text: pair.element, at: pos + 1, open: { reading = PastedRead(text: pair.element) }, remove: { held.remove(at: pair.offset) })
                        }
                    }
                    // The row takes the height of its tallest card, not the space offered: without this the cards stretch to
                    // fill it and the PASTED tag sinks to the bottom of a tall empty card.
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, inset)
                    .padding(.top, 10)
                }
                .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .sheet(item: $reading) { read in
            PastedSheet(text: read.text)
                .themed()
                .presentationDetents([.medium, .large])
        }
    }
}

/// All of a held paste or a long message, to read: the whole text in 13-point monospaced, selectable. One SwiftUI Text can go
/// blank when very tall, so this is a UITextView.
struct PastedSheet: View {
    let text: String
    var title = "Pasted text"
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ReadableText(text: text, ink: UIColor(theme.ink))
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    }
                }
        }
    }
}

/// Long text to read: a UITextView that is not editable, is selectable, and scrolls itself. The font scales with the phone's
/// text size, as the app's own text does.
struct ReadableText: UIViewRepresentable {
    let text: String
    let ink: UIColor

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = true
        view.backgroundColor = .clear
        view.textContainerInset = UIEdgeInsets(top: 8, left: 4, bottom: 8, right: 4)
        view.text = text
        view.textColor = ink
        view.font = font
        return view
    }

    func updateUIView(_ uiView: UITextView, context: Context) {
        // Set the text only when it differs: setting it on every redraw resets the selection the reader has.
        if uiView.text != text { uiView.text = text }
        uiView.textColor = ink
        uiView.font = font
    }

    /// 13-point monospaced, scaled by the phone's text size.
    private var font: UIFont {
        UIFontMetrics.default.scaledFont(for: UIFont.monospacedSystemFont(ofSize: 13, weight: .regular))
    }
}
