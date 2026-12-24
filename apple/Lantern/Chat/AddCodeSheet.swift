import LanternView
import SwiftUI
import UIKit

/// How the sheet asks the Mac for a chat's files: found by name, read as text.
struct CodeFiles {
    let find: (String) async throws -> [String]
    let read: (String) async throws -> String
}

/// "Add code", from the message box's +: Paste (code typed or pasted, its language guessed until one is picked) or From a file
/// (a file of the chat's folder, found by name, and lines of it picked), and a saffron button that puts it above the box as a
/// code card, sent as a fenced block with the message. From a file is only offered when the Mac sends files.
struct AddCodeSheet: View {
    enum Source: String, Hashable, Identifiable {
        case paste, file
        var id: String { rawValue }
    }

    let files: CodeFiles?
    let add: (String) -> Void
    @State var source: Source
    @Environment(\.dismiss) private var dismiss
    @Environment(\.theme) private var theme
    @Environment(\.verticalSizeClass) private var heightClass

    @State private var code = ""
    /// The language picked, or nil while it is guessed from the code.
    @State private var picked: String?
    @State private var query = ""
    @State private var found: [String]?
    @State private var path: String?
    @State private var text: String?
    @State private var pick: LinePick?
    @State private var problem: String?
    /// The file search has the keyboard.
    @FocusState private var searching: Bool
    /// The code editor has it.
    @State private var typing = false
    /// The language row's height at this text size: the code card gets the rest.
    @State private var languagesHeight: CGFloat = 0

    /// A phone on its side: too short for the button's bar under the code, so it goes up beside Close.
    private var short: Bool { heightClass == .compact }
    private var lang: String { picked ?? guessLang(code) }
    private var lines: [String] { text?.components(separatedBy: "\n") ?? [] }
    private var ready: Bool { source == .paste ? !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty : path != nil && text != nil && pick != nil }
    private var words: String {
        guard source == .file else { return "Add code" }
        guard let pick else { return "Pick lines to add" }
        return pick.start == pick.end ? "Add line \(pick.label)" : "Add lines \(pick.label)"
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                // Short and typing, the switch makes way for the code.
                if files != nil, !(short && typing && source == .paste) {
                    Segmented(title: "Where the code comes from", options: [(Source.paste, "Paste"), (Source.file, "From a file")],
                              selection: $source)
                        .padding(.horizontal, 16)
                }
                if source == .paste { paste } else { fromFile }
            }
            .padding(.top, 8)
            // The button is a system bar: what scrolls under it is lifted clear of it at the end of the scroll and softened by the
            // scroll edge effect, never cut by a drawn fade. What fits sits above it and never goes under it.
            .safeAreaBar(edge: .bottom) {
                if !short {
                    Button {
                        finish()
                    } label: {
                        Text(words)
                            .font(.lantern(.body).weight(.semibold))
                            .monospacedDigit()
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.glassProminent)
                    // Until there is something to add it is a quiet pill whose words still read (a dimmed saffron one vanished in Dark).
                    .tint(ready ? theme.accent : theme.raised)
                    .foregroundStyle(ready ? theme.onAccent : theme.muted)
                    .disabled(!ready)
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 8)
                }
            }
            .navigationTitle("Add code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                if short {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(words) { finish() }.disabled(!ready)
                    }
                }
            }
        }
        .task(id: query) { await search() }
    }

    /// The Paste page lays itself out to the room it has (the keyboard takes half the sheet): the code card takes what the
    /// language row leaves, so neither is cut and nothing sits under the button, and it scrolls only when even the smallest
    /// card won't fit. One editor whatever the height: only its frame changes, so the caret and the keyboard stay through a
    /// rotation (two editors, one for each way of laying out, lost them and left the app spinning).
    private var paste: some View {
        GeometryReader { room in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    // Short, the card has all the room and the languages are a scroll away.
                    codeCard.frame(height: short ? max(80, room.size.height) : max(120, room.size.height - languagesHeight - 14))
                    languages.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { languagesHeight = $0 }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
    }

    /// Where the code is typed or pasted, under the name of its language.
    private var codeCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text((codeLangs.first { $0.id == lang }?.label ?? (lang.isEmpty ? "Plain text" : lang)) + (picked == nil && !lang.isEmpty ? " · guessed" : ""))
                .font(.lantern(.caption).weight(.bold))
                .textCase(.uppercase)
                .foregroundStyle(theme.muted)
            ZStack(alignment: .topLeading) {
                if code.isEmpty {
                    Text("Paste or type code")
                        .font(.system(size: 14, design: .monospaced))
                        .foregroundStyle(theme.faint)
                        .padding(.top, 8)
                        .padding(.leading, 5)
                }
                CodeEditor(text: $code, typing: $typing)
            }
        }
        .padding(14)
        .background(theme.raised, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .padding(.horizontal, 16)
    }

    /// The languages to pick from, in a row that scrolls sideways.
    private var languages: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Language")
                .font(.lantern(.caption).weight(.semibold))
                .textCase(.uppercase)
                .foregroundStyle(theme.muted)
                .padding(.leading, 20)
            // The row runs to the screen's edges and starts at the page's margin, so a chip is never cut at the margin.
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(codeLangs, id: \.id) { l in
                        let on = l.id == lang
                        Button { picked = l.id } label: {
                            Text(l.label)
                                .font(.lantern(.callout).weight(on ? .bold : .medium))
                                .foregroundStyle(theme.ink)
                                .padding(.horizontal, 14)
                                .frame(minHeight: 36)
                                .background(on ? theme.accent.opacity(0.22) : theme.raised, in: Capsule())
                                .overlay(Capsule().strokeBorder(on ? theme.accent : .clear, lineWidth: 1.5))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
            }
            .contentMargins(.horizontal, 16, for: .scrollContent)
        }
    }

    private var fromFile: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let path {
                Button {
                    self.path = nil
                    text = nil
                    pick = nil
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "doc.text").foregroundStyle(theme.muted)
                        Text(nameAndDir(path).name).font(.lantern(.callout)).foregroundStyle(theme.ink).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(nameAndDir(path).dir).font(.lantern(.footnote)).foregroundStyle(theme.muted).lineLimit(1).truncationMode(.head)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 40)
                    .background(theme.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(path). Pick another file")
                .padding(.horizontal, 16)
                Text("Tap a line, then another to pick the lines between.")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                    .padding(.horizontal, 16)
                if let problem { problemLine(problem) }
                if text == nil, problem == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(20)
                    Spacer()
                } else if text != nil {
                    linePicker
                }
            } else {
                TextField("Find a file by its name", text: $query)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.lantern(.body))
                    .padding(.horizontal, 12)
                    .frame(height: 40)
                    .background(theme.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .focused($searching)
                    .padding(.horizontal, 16)
                    .onAppear { searching = true }
                if let problem { problemLine(problem) }
                List {
                    if found?.isEmpty == true {
                        Text("No file of this chat's folder is called that.").font(.lantern(.callout)).foregroundStyle(theme.muted)
                    }
                    ForEach(found ?? [], id: \.self) { p in
                        Button { open(p) } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "doc.text").foregroundStyle(theme.faint)
                                Text(nameAndDir(p).name).font(.lantern(.body)).foregroundStyle(theme.ink).lineLimit(1)
                                Spacer(minLength: 8)
                                Text(nameAndDir(p).dir).font(.lantern(.footnote)).foregroundStyle(theme.faint).lineLimit(1).truncationMode(.head)
                            }
                        }
                        .accessibilityLabel(p)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
        }
    }

    private var linePicker: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                        let n = i + 1
                        let on = pick.map { n >= $0.start && n <= $0.end } ?? false
                        HStack(spacing: 0) {
                            Text("\(n)")
                                .frame(width: 40, alignment: .trailing)
                                .padding(.trailing, 10)
                                .foregroundStyle(on ? theme.accentInk : theme.faint)
                            Text(line.isEmpty ? " " : line)
                                .lineLimit(1)
                                .foregroundStyle(theme.ink)
                            Spacer(minLength: 0)
                        }
                        .font(.system(size: 13, design: .monospaced))
                        .frame(height: 22)
                        .background(on ? theme.accent.opacity(0.18) : .clear)
                        .overlay(alignment: .leading) { Rectangle().fill(on ? theme.accent : .clear).frame(width: 3) }
                        .contentShape(Rectangle())
                        .onTapGesture { pick = pickLine(pick, n) }
                        .sensoryFeedback(.selection, trigger: on)
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel("Line \(n): \(line)")
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                        .id(n)
                    }
                }
                .padding(.vertical, 10)
            }
            .background(theme.raised, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .padding(.horizontal, 8)
            .onAppear { if let pick { reader.scrollTo(max(1, pick.start - 4), anchor: .top) } }
        }
    }

    private func problemLine(_ text: String) -> some View {
        Text(text).font(.lantern(.footnote)).foregroundStyle(theme.del).padding(.horizontal, 20)
    }

    private func search() async {
        guard let files, source == .file, path == nil else { return }
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { found = nil; return }
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        do {
            found = try await files.find(q)
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
    }

    private func open(_ p: String) {
        guard let files else { return }
        path = p
        text = nil
        pick = nil
        problem = nil
        Task {
            do { text = try await files.read(p) } catch { problem = "That file didn't come through." }
        }
    }

    private func finish() {
        if source == .file, let path, let pick {
            add(fenced(lines[(pick.start - 1) ..< min(pick.end, lines.count)].joined(separator: "\n"), lang: langOfPath(path),
                       from: CodeFrom(path: path, start: pick.start, end: pick.end)))
        } else {
            add(fenced(code, lang: lang))
        }
        dismiss()
    }
}

/// Where code is typed or pasted, kept exactly as it is typed. SwiftUI's TextEditor can't turn off iOS's smart punctuation,
/// which makes "testing" into “testing” and -- into a dash, and code like that doesn't compile. It takes the keyboard as it
/// appears, and `typing` says whether it still has it.
private struct CodeEditor: UIViewRepresentable {
    @Binding var text: String
    @Binding var typing: Bool
    @Environment(\.theme) private var theme

    func makeUIView(context: Context) -> UITextView {
        let view = FocusedTextView()
        view.backgroundColor = .clear
        view.font = .monospacedSystemFont(ofSize: 14, weight: .regular)
        view.autocapitalizationType = .none
        view.autocorrectionType = .no
        view.spellCheckingType = .no
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.inlinePredictionType = .no
        view.keyboardDismissMode = .interactive
        view.accessibilityLabel = "Code"
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.editor = self
        // Only when it differs: setting it moves the caret to the end.
        if view.text != text { view.text = text }
        view.textColor = UIColor(theme.ink)
        view.tintColor = UIColor(theme.ink)
    }

    func makeCoordinator() -> Coordinator { Coordinator(editor: self) }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        var editor: CodeEditor
        init(editor: CodeEditor) { self.editor = editor }
        func textViewDidChange(_ view: UITextView) { editor.text = view.text }
        func textViewDidBeginEditing(_ view: UITextView) { editor.typing = true }
        func textViewDidEndEditing(_ view: UITextView) { editor.typing = false }
    }

    /// A text view that takes the keyboard when it first comes on screen.
    private final class FocusedTextView: UITextView {
        private var asked = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, !asked else { return }
            asked = true
            // After this layout: taking the keyboard here would change the sheet's state while it is being drawn.
            DispatchQueue.main.async { [weak self] in _ = self?.becomeFirstResponder() }
        }
    }
}

/// Code added to the message, held above the box until it goes: its language, its first lines, and a way to take it off.
struct CodeCard: View {
    let block: String
    let remove: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        let parts = unfenced(block)
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(langTag(parts?.lang ?? "")).font(.lantern(.caption).weight(.bold)).foregroundStyle(theme.muted)
                    if let path = parts?.path, let start = parts?.start, let end = parts?.end {
                        Text("\(nameAndDir(path).name):\(start)–\(end)").font(.lantern(.caption)).foregroundStyle(theme.muted).lineLimit(1)
                    }
                }
                Text(parts?.code ?? block)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(theme.ink)
                    .lineLimit(3)
            }
            Spacer(minLength: 0)
            Button(action: remove) {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(theme.muted)
                    .frame(width: 22, height: 22)
                    .background(theme.raised, in: Circle())
            }
            .accessibilityLabel("Remove code")
        }
        .padding(10)
        .background(theme.raised.opacity(0.7), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
