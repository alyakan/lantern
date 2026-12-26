import LanternStore
import LanternView
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The message bar at the foot of a chat: one Liquid Glass box across it, with nothing behind. It holds the plus at its left
/// end and at its right end one button: the microphone until there is something to send, then Send; while Claude works with
/// nothing written, Stop in its place. Both stay on the last line as the words grow. The chat screen puts the threads'
/// circle beside the box.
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
    /// Bumped by the screen to put the keyboard up.
    var typeNow = 0
    /// Pictures are being held over the chat: the box says it takes them.
    var dropping = false
    /// The pictures let go over the chat, which the box takes as it does picked ones.
    var dropped: Binding<[NSItemProvider]> = .constant([])
    @Environment(\.theme) private var theme
    @Environment(\.sendFlights) private var flights
    @FocusState private var focused: Bool
    @State private var library = false
    @State private var camera = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var preparing = false
    @State private var photoProblem: String?
    @State private var dictation = Dictation()
    /// The box's own text view, for the list rules and the "+" menu (see `textView`).
    @State private var box = FieldSeen()
    /// The text a list rule (or sending) last put in the box, so that change is not ruled on again.
    @State private var listWrote: String?
    #if DEBUG
        // `-fixture chat -at addcode` (or `addcode-file`): the Add code sheet already open, for its screenshots.
        @State private var addingCode: AddCodeSheet.Source? = Fixture.requested == .chat
            ? (Fixture.at == "addcode" ? .paste : Fixture.at == "addcode-file" ? .file : nil) : nil
    #else
        @State private var addingCode: AddCodeSheet.Source?
    #endif

    private var terminal: Bool { isTerminal(text, canRun: canRun) }
    /// What the field holds: the text, without the "!" of a terminal (as on the Mac).
    private var shown: String { terminal ? commandOf(text) : text }
    private var typed: Binding<String> {
        Binding { shown } set: {
            text = boxText($0, over: text, canRun: canRun)
            // (Also seen to when the text has changed, before it is drawn; this is for a "!" that changed nothing.)
            if terminal, $0.first == "!" { Task { matchField() } }
        }
    }

    private var attached: [PickedImage] { photos?.wrappedValue ?? [] }
    private var ready: Bool {
        guard !preparing else { return false }
        return !(terminal ? shown : sentList(text)).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (!terminal && (!attached.isEmpty || !held.isEmpty))
    }

    /// The least height of the box, and the side of the square each of its two buttons takes.
    fileprivate static let height: CGFloat = 46
    /// Above and below the words, inside the box.
    fileprivate static let wordsPadding: CGFloat = 13
    /// The words' room on the left when the box has no plus (a terminal).
    private static let inset: CGFloat = 16
    /// Where the words start, from the box's left edge.
    private var wordsInset: CGFloat { terminal ? Self.inset : Self.height }

    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        field
        .keyboardAfterTurn($focused, down: false)
        .onChange(of: typeNow) { focused = true }
        // A field keeps its old face while it has the keyboard, so "!" left a command in the words' face until the box was
        // left: the mode's own goes on its view at once.
        .onChange(of: terminal) { _, now in textView?.font = OnWordsLine.face(terminal: now, size: textSize) }
        .padding(.leading, 12)
        .padding(.trailing, trailing)
        .padding(.bottom, 8)
        .animation(.calm(.snappy(duration: 0.22)), value: ready)
        .animation(.calm(.snappy(duration: 0.22)), value: working)
        .animation(.calm(.smooth(duration: 0.25)), value: terminal)
        .animation(.calm(.smooth(duration: 0.25)), value: attached.map(\.id))
        .animation(.calm(.smooth(duration: 0.25)), value: held)
        .sheet(item: $addingCode) { source in
            AddCodeSheet(files: files, add: { held.append($0) }, source: source)
                .themed()
                .presentationDetents([.large])
        }
        .animation(.calm(.snappy(duration: 0.22)), value: dictation.listening)
        // What a change to the box becomes (see boxChange): a long paste held as a card, a list rule, or nothing. Only the
        // person's own change counts, with the field focused: a draft put back is neither a paste nor typed. Typing by hand
        // ends dictation; so does a "!".
        .onChange(of: text) { old, now in
            if terminal || isTerminal(old, canRun: canRun) { matchField() }
            let ours = now == listWrote
            listWrote = nil
            let change = boxChange(
                old: old, new: now, ours: ours, focused: focused, terminal: terminal, listening: dictation.listening,
                dictated: now == dictation.lastWritten, composing: composing, caret: cursor(in: now)?.from
            )
            if case let .held(pasted, rest) = change {
                held.append(pasted)
                listWrote = rest
                text = rest
                return
            }
            if dictation.listening, now != dictation.lastWritten || terminal { dictation.cancel() }
            if case let .list(edit) = change { apply(edit, from: now) }
        }
        // Seen once it has the keyboard, so the "+" menu still knows the cursor's line after the keyboard has gone.
        .onChange(of: focused) { _, has in
            if has { Task { _ = textView } }
        }
        .onDisappear { dictation.cancel() }
        .photosPicker(isPresented: $library, selection: $picked, maxSelectionCount: photoRoom(attached: attached.count), selectionBehavior: .ordered, matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await take(items) }
        }
        .onChange(of: dropped.wrappedValue, initial: true) { _, items in
            guard !items.isEmpty else { return }
            dropped.wrappedValue = []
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
            // Thin, in the text's colour, as the mic across the box is.
            Image(systemName: "plus")
                .font(.system(size: 20, weight: .regular))
                .foregroundStyle(theme.ink)
                .frame(width: Self.height, height: Self.height)
                .contentShape(Rectangle())
        }
        // Top to bottom as written, whichever way the menu opens.
        .menuOrder(.fixed)
        .accessibilityLabel("Add photos, code or a list")
    }

    /// The box's text view: the one being typed into, else the one last seen. The cursor is read and written here, not
    /// through SwiftUI's selection, which can be from an earlier text (and measuring it against this one crashed). It is
    /// also asked to bring its Return here first (see ReturnKey).
    private var textView: UITextView? {
        if focused, let view = UIResponder.firstNow() as? UITextView, view.isEditable {
            box.view = view
            ReturnKey.ask(view, take: takeReturn, back: takeBackspace)
        }
        guard let view = box.view, view.window != nil else { return nil }
        return view
    }

    /// The cursor or selection in `text`, counted in characters; nil when the field has none, or holds other words.
    private func cursor(in text: String) -> (from: Int, to: Int)? {
        guard let view = textView, view.text == text else { return nil }
        return characterRange(view.selectedRange, in: text)
    }

    /// An input method has letters not yet made into words: editing the text now would break them.
    private var composing: Bool { (UIResponder.firstNow() as? UITextInput)?.markedTextRange != nil }

    /// Puts what a list rule worked out from `source` into the box, and says so to VoiceOver when a list starts or ends.
    /// It goes into the text view itself, at once and as typing does: the next key then lands in the new text, and Undo
    /// can take it back. A field that has moved on since `source` is left alone, so no typed word is ever written over.
    private func apply(_ edit: ListEdit, from source: String) {
        let view = textView
        if let view, view.text != source { return }
        if let view, view.text != edit.text {
            listWrote = edit.text
            let change = fieldChange(from: view.text, to: edit.text)
            if let start = view.position(from: view.beginningOfDocument, offset: change.range.location),
               let end = view.position(from: start, offset: change.range.length), let range = view.textRange(from: start, to: end) {
                view.replace(range, withText: change.text)
            }
        }
        if edit.text != text {
            listWrote = edit.text
            text = edit.text
        }
        view?.selectedRange = fieldRange(from: edit.from, to: edit.to, in: edit.text)
        if let announce = edit.announce {
            AccessibilityNotification.Announcement(announce == .bulleted ? "Bulleted list" : announce == .numbered ? "Numbered list" : "List ended").post()
        }
    }

    private func toggleList(_ kind: ListKind) {
        dictation.cancel()
        let view = textView
        let was = view?.text ?? text
        guard let edit = listMenuEdit(text: was, selection: view?.selectedRange, kind: kind, composing: view?.markedTextRange != nil) else { return }
        focused = true
        apply(edit, from: was)
    }

    /// Return, before the field acts on it: on a list line the next item starts (or an empty one ends the list) inside the
    /// key press itself, so the field keeps the keyboard and the next key lands after it.
    private func takeReturn() -> Bool {
        guard !terminal, !composing, let view = textView, let was = view.text, let edit = listReturn(text: was, selection: view.selectedRange) else { return false }
        apply(edit, from: was)
        return true
    }

    /// Backspace, before the field acts on it: at the start of a terminal there is only the "!" (not shown) to take away.
    private func takeBackspace() -> Bool {
        guard terminal, !composing, textView?.selectedRange == NSRange(location: 0, length: 0) else { return false }
        leaveTerminal()
        return true
    }

    /// Puts what the box should show into its field: a "!" typed or pasted there goes, and a command that was run is cleared.
    /// While the field is typed in, SwiftUI leaves it the words it has when they aren't the box's text. Into the text view
    /// itself, as `apply` does, so the cursor stays with its letter.
    private func matchField() {
        guard !composing, let view = textView, let was = view.text, was != shown else { return }
        let change = fieldChange(from: was, to: shown)
        guard let start = view.position(from: view.beginningOfDocument, offset: change.range.location),
              let end = view.position(from: start, offset: change.range.length), let range = view.textRange(from: start, to: end) else { return }
        let cursor = view.selectedRange
        let moved = change.range.location < cursor.location ? change.text.utf16.count - change.range.length : 0
        view.replace(range, withText: change.text)
        view.selectedRange = NSRange(location: min(max(0, cursor.location + moved), view.text.utf16.count), length: 0)
    }

    private func leaveTerminal() { text = withoutBang(text) }

    private func take(_ items: [PhotosPickerItem]) async {
        var images: [UIImage] = []
        preparing = true
        for item in items {
            if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) { images.append(image) }
        }
        await add(images, failed: images.count < items.count)
    }

    private func take(_ items: [NSItemProvider]) async {
        // No more are read than the message has room for.
        let wanted = items.prefix(photoRoom(attached: attached.count))
        var images: [UIImage] = []
        preparing = true
        for item in wanted {
            if let data = await item.imageData(), let image = UIImage(data: data) { images.append(image) }
        }
        await add(images, failed: images.count < wanted.count)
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
        // The box's markers go out as markdown's, in the words and in anything cut from them into a card.
        let whole = outgoingMessage(text: text, held: held, command: asCommand)
        listWrote = whole
        text = whole
        if !asCommand { held = [] }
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
                .font(.system(size: mode == .stop ? 13 : mode == .send ? 15 : mode == .mic ? 18 : 17, weight: mode == .send || mode == .stop ? .bold : mode == .mic ? .regular : .semibold))
                .foregroundStyle(mode == .mic ? theme.ink : mode == .send && !ready ? theme.faint : theme.onAccent)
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
        .animation(.calm(.snappy(duration: 0.22)), value: mode)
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
        .transition(.grows(from: 0.6))
    }

    /// The box: what is held above the words (the terminal line, pastes, photos) and the words, growing upward as lines are
    /// added, with the plus at its left end and the one button at its right.
    private var field: some View {
        VStack(alignment: .leading, spacing: 0) {
            // A "!" first makes the box a terminal, as on the Mac: what is typed runs in the chat's folder, after a swipe.
            if terminal {
                HStack(alignment: .top, spacing: 0) {
                    Label("Terminal: runs in this chat's folder on your Mac", systemImage: "terminal")
                        .font(.lantern(.caption).weight(.semibold))
                        .foregroundStyle(theme.accentInk)
                        .padding(.top, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button { leaveTerminal() } label: {
                        Image(systemName: "xmark")
                            .font(.lantern(.caption).weight(.semibold))
                            .foregroundStyle(theme.muted)
                            // As the box's other buttons: at the largest text it would run over the corner.
                            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                            .frame(width: Self.height, height: 34)
                            // A finger's height, without making the line taller.
                            .contentShape(Rectangle().inset(by: -5))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Leave the terminal")
                }
                .padding(.leading, 16)
                .transition(.slides(from: .bottom))
            }
            if !terminal {
                HeldCards(held: $held, inset: 12)
            }
            if !attached.isEmpty || preparing {
                thumbnails
                    .transition(.slides(from: .bottom))
            }
            if let problem = photoProblem ?? dictation.problem {
                Text(problem)
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.del)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
            }
            HStack(alignment: .bottom, spacing: 0) {
                if !terminal {
                    plus
                        .modifier(OnWordsLine(terminal: false))
                        .transition(.grows(from: 0.6))
                }
                let prompt = terminal ? "Type a command" : dropping ? "Drop to add to your message" : dictation.listening ? (dictation.ready ? "Listening…" : "Getting ready…") : placeholder ?? (working ? "Add to what Claude is doing" : "Reply to Claude")
                // The placeholder is drawn here, not by the field, so it can stay away while a message flies out of the box: the box is
                // empty the moment the bubble lifts, and the words come back only once the bubble has gone.
                let flying = flights?.inAir == true
                TextField("", text: typed, axis: .vertical)
                    .accessibilityLabel(prompt)
                    .overlay(alignment: .topLeading) {
                        if shown.isEmpty {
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
                    .padding(.leading, terminal ? Self.inset : 0)
                    .padding(.vertical, Self.wordsPadding)
                    // (A smaller line than the buttons, a terminal's, stays in the middle of the box.)
                    .frame(minHeight: Self.height)
                    .submitLabel(.return)
                HStack(spacing: 0) {
                    if dictation.listening, mode != .listening {
                        listeningButton
                    }
                    action
                }
                .modifier(OnWordsLine(terminal: terminal))
            }
            .frame(minHeight: Self.height)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(dictation.listening ? .regular.tint(theme.del.opacity(0.22)) : theme.overChat, in: RoundedRectangle(cornerRadius: Self.height / 2, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Self.height / 2, style: .continuous).strokeBorder(dropping ? theme.accent : terminal ? theme.accent.opacity(0.6) : .clear, lineWidth: 1.5))
        .animation(.easeInOut(duration: 0.15), value: dropping)
        // Where the words are typed, for a sent message to fly from: the bubble's own margin before them, not the plus (kept in
        // a plain property: nothing redraws for it).
        .onGeometryChange(for: CGRect.self) { [lead = wordsInset - Self.inset] proxy in
            let box = proxy.frame(in: .global)
            return CGRect(x: box.minX + lead, y: box.minY, width: box.width - lead, height: box.height)
        } action: { flights?.field = $0 }
    }
}

/// Stands a control of the bar on the middle of the last line of words as the eye reads it, between the middle of the small
/// letters and that of the capitals. The box is taller than its 46pt buttons, much taller at large text sizes, so standing
/// them on its bottom edge puts them low. Where that middle lies comes from a one-line copy of the box's field that is
/// never seen, and the font's own measures: the real field can't say (its baselines are nonsense while it is empty, and
/// past its own height over several lines).
struct OnWordsLine: ViewModifier {
    /// The box's words are a terminal's: smaller, and monospaced.
    let terminal: Bool
    @Environment(\.dynamicTypeSize) private var size

    func body(content: Content) -> some View {
        ZStack(alignment: Alignment(horizontal: .center, vertical: .wordsMiddle)) {
            ruler
            content
        }
    }

    /// The box's words as UIKit has them: what its `.lantern(.body)` and `.lantern(.mono)` come to at a text size.
    static func face(terminal: Bool, size: DynamicTypeSize) -> UIFont {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        guard terminal else { return .preferredFont(forTextStyle: .body, compatibleWith: traits) }
        // From the text style's own description, which keeps its line spacing as SwiftUI's face does.
        let styled = UIFontDescriptor.preferredFontDescriptor(withTextStyle: .footnote, compatibleWith: traits)
        return UIFont(descriptor: styled.withDesign(.monospaced) ?? styled, size: 0)
    }

    private var ruler: some View {
        let font = Self.face(terminal: terminal, size: size)
        // How far over the baseline that middle is.
        let rise = (font.capHeight + font.xHeight) / 4
        return TextField("", text: .constant("x"), axis: .vertical)
            .font(terminal ? .lantern(.mono) : .lantern(.body))
            .lineLimit(1 ... 8)
            .padding(.vertical, Composer.wordsPadding)
            .frame(minHeight: Composer.height)
            // (A set width, not fixedSize: asked for its own size this field says less than it takes.)
            .frame(width: 100)
            .frame(width: 0)
            .hidden()
            .disabled(true)
            .accessibilityHidden(true)
            // (Made anew with the mode: a field doesn't take another face while it stands.)
            .id(terminal)
            .alignmentGuide(.wordsMiddle) { $0[.firstTextBaseline] - rise }
    }
}

private extension VerticalAlignment {
    private enum WordsMiddle: AlignmentID {
        static func defaultValue(in d: ViewDimensions) -> CGFloat { d[VerticalAlignment.center] }
    }

    static let wordsMiddle = VerticalAlignment(WordsMiddle.self)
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

/// The composer's text view, once seen; not held on to.
@MainActor private final class FieldSeen {
    weak var view: UITextView?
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

/// Pictures dragged from another app may be let go anywhere on the chat, while it has a box to put them in.
struct TakesPictures: ViewModifier {
    let on: Bool
    @Binding var over: Bool
    @Binding var taken: [NSItemProvider]

    func body(content: Content) -> some View {
        content.onDrop(of: on ? [.image] : [], isTargeted: $over) { items in
            taken = items
            return !items.isEmpty
        }
    }
}

private extension NSItemProvider {
    /// The picture it holds, as it was given.
    func imageData() async -> Data? {
        await withCheckedContinuation { done in
            _ = loadDataRepresentation(for: .image) { data, _ in done.resume(returning: data) }
        }
    }
}
