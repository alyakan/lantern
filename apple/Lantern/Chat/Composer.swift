import LanternStore
import LanternView
import PhotosUI
import SwiftUI

/// The message bar at the foot of a chat, as WhatsApp lays it out, each part its own Liquid Glass shape of one height with
/// nothing behind them: the plus, and the field, which holds at its right end one button: the microphone until there is
/// something to send, then Send; while Claude works with nothing written, Stop in its place. The chat screen puts the threads' circle beside it, in the same
/// GlassEffectContainer, so the shapes melt into each other as they come and go.
struct Composer: View {
    @Binding var text: String
    let working: Bool
    /// In place of the chat's own words ("Sends once your chat starts").
    var placeholder: String?
    /// Whether a "!" first makes it a terminal (not before the chat is there).
    var canRun = true
    /// The photos attached; nil: this box takes none (a Mac that can't, or before the chat is there).
    var photos: Binding<[PickedImage]>?
    /// The long pastes taken out of the box and held above it (and the code blocks Add code made), sent with the message.
    /// The screen owns it: the box leaves the screen while a question is docked, and its state would go with it.
    @Binding var held: [String]
    /// The chat's files, for Add code's From a file; nil when the Mac doesn't send them.
    var files: CodeFiles?
    /// Sends what is in the box: true when it was typed as a terminal command. Told, not read back from the text: a held paste
    /// that starts with "!" goes first in the message and must not turn it into a command.
    let send: (_ asCommand: Bool) -> Void
    let stop: () -> Void
    /// The room on the right: less where the threads' circle sits beside the bar.
    var trailing: CGFloat = 12
    @Environment(\.theme) private var theme
    @Environment(\.sendFlights) private var flights
    @FocusState private var focused: Bool
    @State private var library = false
    @State private var camera = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var preparing = false
    @State private var photoProblem: String?
    @State private var dictation = Dictation()
    /// Where the cursor is, for the list rules and the "+" menu.
    @State private var selection: TextSelection?
    /// The text a list rule (or sending) last put in the box, so that change is not ruled on again.
    @State private var listWrote: String?
    /// A hardware Return just started a list item. The field leaves itself on that key anyway: this is the field and where its
    /// cursor belongs, to take both back (SwiftUI's own focusing would put the cursor at the end).
    @State private var listReturned: (field: UITextView?, at: NSRange)?
    #if DEBUG
        // `-fixture chat -at addcode` (or `addcode-file`): the Add code sheet already open, for its screenshots.
        @State private var addingCode: AddCodeSheet.Source? = Fixture.requested == .chat
            ? (Fixture.at == "addcode" ? .paste : Fixture.at == "addcode-file" ? .file : nil) : nil
    #else
        @State private var addingCode: AddCodeSheet.Source?
    #endif

    private var terminal: Bool { isTerminal(text, canRun: canRun) }
    private var attached: [PickedImage] { photos?.wrappedValue ?? [] }
    private var ready: Bool {
        guard !preparing else { return false }
        return !(terminal ? commandOf(text) : sentList(text)).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (!terminal && (!attached.isEmpty || !held.isEmpty))
    }

    /// The height of every shape in the bar (the circles, and the field when it holds one line).
    private static let height: CGFloat = 46

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if !terminal {
                plus
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
            field
        }
        .padding(.leading, 12)
        .padding(.trailing, trailing)
        .padding(.bottom, 8)
        .animation(.snappy(duration: 0.22), value: ready)
        .animation(.snappy(duration: 0.22), value: working)
        .animation(.smooth(duration: 0.25), value: terminal)
        .animation(.smooth(duration: 0.25), value: attached.map(\.id))
        .animation(.smooth(duration: 0.25), value: held)
        .sheet(item: $addingCode) { source in
            AddCodeSheet(files: files, add: { held.append($0) }, source: source)
                .themed()
                .presentationDetents([.large])
        }
        .animation(.snappy(duration: 0.22), value: dictation.listening)
        // A long paste is taken out of the box and held as a card. Only a real paste counts: the field focused (a draft
        // put back is not a paste), not a terminal, and not dictation. Typing by hand ends dictation; so does a "!".
        .onChange(of: text) { old, now in
            if focused, !terminal, !dictation.listening, let part = pastedPart(old, now) {
                held.append(part.pasted)
                text = part.rest
                return
            }
            if dictation.listening, now != dictation.lastWritten || terminal { dictation.cancel() }
            // Lists, after the long paste: only what the person typed, pasted or deleted here, never dictation's words, a draft
            // put back, the rules' own change or the text of a keyboard still composing (Japanese, Chinese).
            let ruled = now == listWrote
            listWrote = nil
            if !ruled, focused, !dictation.listening, now != dictation.lastWritten, !composing,
                      let edit = listTyping(old: old, new: now, caret: cursor(in: now)?.from) {
                apply(edit)
            }
        }
        .onDisappear { dictation.cancel() }
        .photosPicker(isPresented: $library, selection: $picked, maxSelectionCount: photoRoom(attached: attached.count), selectionBehavior: .ordered, matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await take(items) }
        }
        .fullScreenCover(isPresented: $camera) {
            CameraPicker { image in
                camera = false
                if let image { Task { await add([image]) } }
            }
            .ignoresSafeArea()
        }
    }

    /// The photos attached, each with a way to take it off.
    private var thumbnails: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(attached, id: \.id) { photo in
                    ZStack(alignment: .topTrailing) {
                        AsyncImage(url: URL(string: photo.uri)) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            theme.raised
                        }
                        .frame(width: 64, height: 64)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        Button {
                            photos?.wrappedValue.removeAll { $0.id == photo.id }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 22, height: 22)
                                .background(.black.opacity(0.6), in: Circle())
                        }
                        .padding(4)
                        .accessibilityLabel("Remove photo")
                    }
                }
                if preparing {
                    ProgressView()
                        .frame(width: 64, height: 64)
                        .background(theme.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
        }
        .accessibilityLabel(photosLabel(attached.count))
    }

    /// The "+": what can be added to the message (a photo taken now, photos from the library, code) as tiles across the
    /// menu's top, and lines from one of the chat's files under them.
    private var plus: some View {
        Menu {
            ControlGroup {
                if photos != nil {
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        Button("Camera", systemImage: "camera") { camera = true }
                            .disabled(photoRoom(attached: attached.count) == 0 || preparing)
                    }
                    Button("Photos", systemImage: "photo.on.rectangle") { library = true }
                        .disabled(photoRoom(attached: attached.count) == 0 || preparing)
                }
                Button("Code", systemImage: "chevron.left.forwardslash.chevron.right") { addingCode = .paste }
            }
            .controlGroupStyle(.menu)
            if files != nil {
                Button("Lines from a file", systemImage: "doc.text") { addingCode = .file }
            }
            Section {
                Button("Bulleted list", systemImage: "list.bullet") { toggleList(.bullet) }
                Button("Numbered list", systemImage: "list.number") { toggleList(.number) }
            }
            // A slash command's words are not prose.
            .disabled(text.hasPrefix("/"))
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 20, weight: .medium))
                .foregroundStyle(theme.ink)
                .frame(width: Self.height, height: Self.height)
                .glassEffect(theme.overChat.interactive(), in: Circle())
                .contentShape(Circle())
        }
        // Top to bottom as written, whichever way the menu opens.
        .menuOrder(.fixed)
        .accessibilityLabel("Add photos, code or a list")
    }

    /// The cursor or selection, counted in characters; nil when the field has none, or one from before the text changed.
    private func cursor(in text: String) -> (from: Int, to: Int)? {
        guard let selection, case let .selection(range) = selection.indices, range.upperBound <= text.endIndex else { return nil }
        return (text.distance(from: text.startIndex, to: range.lowerBound), text.distance(from: text.startIndex, to: range.upperBound))
    }

    /// An input method has letters not yet made into words: editing the text now would break them.
    private var composing: Bool { (UIResponder.firstNow() as? UITextInput)?.markedTextRange != nil }

    /// Puts what a list rule worked out into the box, and says so to VoiceOver when a list starts or ends.
    private func apply(_ edit: ListEdit) {
        if edit.text != text {
            listWrote = edit.text
            text = edit.text
        }
        let from = edit.text.index(edit.text.startIndex, offsetBy: edit.from, limitedBy: edit.text.endIndex) ?? edit.text.endIndex
        let to = edit.text.index(edit.text.startIndex, offsetBy: edit.to, limitedBy: edit.text.endIndex) ?? edit.text.endIndex
        selection = from == to ? TextSelection(insertionPoint: from) : TextSelection(range: from ..< to)
        if let announce = edit.announce {
            AccessibilityNotification.Announcement(announce == .bulleted ? "Bulleted list" : announce == .numbered ? "Numbered list" : "List ended").post()
        }
    }

    private func toggleList(_ kind: ListKind) {
        dictation.cancel()
        var at = cursor(in: text) ?? (text.count, text.count)
        // A box not yet tapped says its cursor is at the start; the line meant is the last.
        if !focused, at == (0, 0) { at = (text.count, text.count) }
        focused = true
        apply(listToggle(text: text, from: at.from, to: at.to, kind: kind))
    }

    /// A hardware keyboard's Return leaves the field; on a list line it starts the next item instead, as the on-screen key does.
    private func returnInList() -> KeyPress.Result {
        // One left from an earlier key must never move the cursor on a later one.
        listReturned = nil
        guard !terminal, !composing, let at = cursor(in: text) else { return .ignored }
        var next = text
        let from = next.index(next.startIndex, offsetBy: at.from), to = next.index(next.startIndex, offsetBy: at.to)
        next.replaceSubrange(from ..< to, with: "\n")
        guard let edit = listTyping(old: text, new: next, caret: at.from + 1) else { return .ignored }
        let field = UIResponder.firstNow() as? UITextView
        apply(edit)
        let caret = edit.text.index(edit.text.startIndex, offsetBy: edit.from, limitedBy: edit.text.endIndex) ?? edit.text.endIndex
        listReturned = (field, NSRange(caret ..< caret, in: edit.text))
        return .handled
    }

    private func takeBackAfterReturn() {
        guard let back = listReturned else { return }
        listReturned = nil
        Task {
            guard let field = back.field, field.becomeFirstResponder() else {
                focused = true
                return
            }
            if NSMaxRange(back.at) <= field.text.utf16.count { field.selectedRange = back.at }
        }
    }

    private func take(_ items: [PhotosPickerItem]) async {
        var images: [UIImage] = []
        preparing = true
        for item in items {
            if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) { images.append(image) }
        }
        await add(images, failed: images.count < items.count)
    }

    private func add(_ images: [UIImage], failed: Bool = false) async {
        preparing = true
        photoProblem = nil
        var ready: [PickedImage] = []
        var lost = failed
        for image in images {
            if let made = await Task.detached(priority: .userInitiated, operation: { preparePhoto(image) }).value { ready.append(made) } else { lost = true }
        }
        preparing = false
        photos?.wrappedValue = Array((attached + ready).prefix(maxImages))
        if lost { photoProblem = "A picture couldn't be used. Try another." }
    }

    /// Sends what is typed with the pastes and code held above it (the held first), and empties the cards.
    private func sendAll() {
        dictation.cancel()
        let asCommand = terminal
        if !asCommand {
            // The bullets go out as markdown's; what is held above the words is left as it is.
            let words = sentList(text)
            listWrote = held.isEmpty ? words : messageWith(held: held, text: words)
            text = listWrote ?? words
            held = []
        }
        send(asCommand)
    }

    /// What the circle on the right is: the microphone while there is nothing to send, then Send. While Claude works with
    /// nothing written it is Stop (and no microphone: the keyboard's own still dictates). It is the red wave (a tap stops
    /// dictation) only while listening with nothing written and Claude idle; otherwise what says it is listening is the
    /// field's red tint and the wave at the field's end.
    private enum Action { case mic, send, listening, stop }

    /// Anything to send, whether or not it can go yet (photos still being prepared make it wait, not turn back into a mic).
    private var hasContent: Bool {
        !sentList(text).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attached.isEmpty || !held.isEmpty
    }

    private var mode: Action {
        if terminal || hasContent { return .send }
        if working { return .stop }
        return dictation.listening ? .listening : .mic
    }

    /// The one circle: it turns from the microphone into Send as soon as there is something to send, and back; while Claude
    /// works with nothing written it is Stop.
    private var action: some View {
        let mode = mode
        let glyph = switch mode {
        case .mic: "mic"
        case .listening: "waveform"
        case .stop: "stop.fill"
        case .send: terminal ? "return" : "arrow.up"
        }
        return Button {
            switch mode {
            case .send:
                sendAll()
            case .listening:
                dictation.stop()
            case .stop:
                stop()
            case .mic:
                photoProblem = nil
                Task { await dictation.start(from: text) { text = $0 } }
            }
        } label: {
            Image(systemName: glyph)
                .font(.system(size: mode == .stop ? 13 : mode == .send ? 15 : 17, weight: mode == .send || mode == .stop ? .bold : .semibold))
                .foregroundStyle(mode == .mic ? theme.ink2 : mode == .send && !ready ? theme.faint : theme.onAccent)
                .contentTransition(.symbolEffect(.replace))
                .symbolEffect(.variableColor.iterative, isActive: mode == .listening)
                .frame(width: 34, height: 34)
                .background(fill(for: mode), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .padding(6)
        .disabled(mode == .send && !ready)
        // An iPad's keyboard sends as the Mac does.
        .keyboardShortcut(mode == .send ? KeyboardShortcut(.return, modifiers: .command) : mode == .stop ? KeyboardShortcut(".", modifiers: .command) : nil)
        .accessibilityLabel(mode == .listening ? "Stop dictation" : mode == .mic ? "Dictate" : mode == .stop ? "Stop" : terminal ? "Run" : working ? "Send after this turn" : "Send")
        .sensoryFeedback(.impact(weight: .light), trigger: ready)
        .animation(.snappy(duration: 0.22), value: mode)
    }

    /// The mic is a bare glyph in the field; Send and Stop are saffron circles (Send grey until it can go); listening is red.
    private func fill(for mode: Action) -> Color {
        switch mode {
        case .mic: .clear
        case .listening: theme.del
        case .stop: theme.accent
        case .send: ready ? theme.accent : theme.raised
        }
    }

    /// While dictation listens and the circle is Send or Stop, the way to stop listening without either: the red wave at the
    /// field's end.
    private var listeningButton: some View {
        Button { dictation.stop() } label: {
            Image(systemName: "waveform")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(theme.onAccent)
                .symbolEffect(.variableColor.iterative)
                .frame(width: 34, height: 34)
                .background(theme.del, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Stop dictation")
        .padding(6)
        .transition(.scale(scale: 0.6).combined(with: .opacity))
    }

    /// The field, a glass shape of its own: what is held above the words (the terminal line, pastes, photos) and the words,
    /// growing upward as lines are added, with the one button at its right end.
    private var field: some View {
        VStack(alignment: .leading, spacing: 0) {
            // A "!" first makes the box a terminal, as on the Mac: what is typed runs in the chat's folder, after a swipe.
            if terminal {
                Label("Terminal: runs in this chat's folder on your Mac", systemImage: "terminal")
                    .font(.lantern(.caption).weight(.semibold))
                    .foregroundStyle(theme.accentInk)
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            if !terminal {
                HeldCards(held: $held, inset: 12)
            }
            if !attached.isEmpty || preparing {
                thumbnails
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            if let problem = photoProblem ?? dictation.problem {
                Text(problem)
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.del)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
            }
            HStack(alignment: .bottom, spacing: 0) {
                let prompt = dictation.listening ? (dictation.ready ? "Listening…" : "Getting ready…") : placeholder ?? (working ? "Add to what Claude is doing" : "Reply to Claude")
                // The placeholder is drawn here, not by the field, so it can stay away while a message flies out of the box: the box is
                // empty the moment the bubble lifts, and the words come back only once the bubble has gone.
                let flying = flights?.inAir == true
                TextField("", text: $text, selection: $selection, axis: .vertical)
                    .accessibilityLabel(prompt)
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text(prompt)
                                .font(terminal ? .lantern(.mono) : .lantern(.body))
                                .foregroundStyle(Color(uiColor: .placeholderText))
                                .lineLimit(1)
                                .opacity(flying ? 0 : 1)
                                .animation(flying ? nil : .easeOut(duration: 0.22 * Motion.slow), value: flying)
                                .allowsHitTesting(false)
                                .accessibilityHidden(true)
                        }
                    }
                    .font(terminal ? .lantern(.mono) : .lantern(.body))
                    .textInputAutocapitalization(terminal ? .never : .sentences)
                    .autocorrectionDisabled(terminal)
                    .lineLimit(1 ... 8)
                    .focused($focused)
                    .padding(.leading, 16)
                    .padding(.vertical, 13)
                    .submitLabel(.return)
                    .onSubmit(takeBackAfterReturn)
                    .onKeyPress(keys: [.return], phases: .down) { press in
                        press.modifiers.isDisjoint(with: [.command, .shift, .option, .control]) ? returnInList() : .ignored
                    }
                if dictation.listening, mode != .listening {
                    listeningButton
                }
                action
            }
            .frame(minHeight: Self.height)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(dictation.listening ? .regular.tint(theme.del.opacity(0.22)) : theme.overChat, in: RoundedRectangle(cornerRadius: Self.height / 2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Self.height / 2, style: .continuous).strokeBorder(terminal ? theme.accent.opacity(0.6) : .clear, lineWidth: 1.5))
        // Where the field is, for a sent message to fly from (kept in a plain property: nothing redraws for it).
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { flights?.field = $0 }
    }
}

/// The camera, for one photo taken now (SwiftUI has no camera view of its own).
struct CameraPicker: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_: UIImagePickerController, context _: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }

        func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            done(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_: UIImagePickerController) { done(nil) }
    }
}

extension UIResponder {
    private static weak var found: UIResponder?

    /// Who has the keyboard now.
    static func firstNow() -> UIResponder? {
        found = nil
        UIApplication.shared.sendAction(#selector(reportFirst), to: nil, from: nil, for: nil)
        return found
    }

    @objc private func reportFirst() { UIResponder.found = self }
}
