import LanternView
import SwiftUI
import UIKit

extension View {
    /// A message's long-press menu: Copy (the whole message, as it was written) and Select Text, which opens its words in a
    /// sheet where any part of them can be picked and copied. SwiftUI's own selection on iOS only ever copies a whole text.
    func messageMenu(_ text: String, markdown: Bool = true) -> some View {
        modifier(MessageMenu(text: text, markdown: markdown))
    }
}

private struct MessageMenu: ViewModifier {
    let text: String
    let markdown: Bool
    @State private var selecting = false

    func body(content: Content) -> some View {
        content
            .contextMenu {
                Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
                Button("Select Text", systemImage: "selection.pin.in.out") { selecting = true }
            }
            .sheet(isPresented: $selecting) {
                SelectTextSheet(text: markdown ? readableText(text) : text)
                    .themed()
                    .presentationDetents([.medium, .large])
            }
            #if DEBUG
                // `-fixture chat -at select`: the summary's words open to select.
                .onAppear { if Fixture.at == "select", text.hasPrefix("Home is in") { selecting = true } }
            #endif
    }
}

/// A message's words, to pick any part of and copy: drag over them, or double-tap a word, as anywhere else on iOS.
struct SelectTextSheet: View {
    let text: String
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SelectableText(text: text, color: UIColor(theme.ink))
                .padding(.horizontal, 12)
                .navigationTitle("Select Text")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Copy All") {
                            UIPasteboard.general.string = text
                            dismiss()
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
                .tint(theme.ink)
        }
    }
}

/// iOS's own text view, read-only: it is what lets a part of the words be selected.
private struct SelectableText: UIViewRepresentable {
    let text: String
    let color: UIColor

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.isSelectable = true
        view.backgroundColor = .clear
        view.adjustsFontForContentSizeCategory = true
        view.font = .preferredFont(forTextStyle: .body)
        view.textContainerInset = UIEdgeInsets(top: 8, left: 0, bottom: 24, right: 0)
        view.dataDetectorTypes = [.link]
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        if view.text != text { view.text = text }
        view.textColor = color
    }
}
