import LanternStore
import LanternView
import PhotosUI
import SwiftUI

/// The message box at the foot of a chat: the words, and Send (saffron, once there is something to send) or Stop while Claude
/// works and nothing is typed.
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
    @Environment(\.theme) private var theme
    @FocusState private var focused: Bool
    @State private var library = false
    @State private var camera = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var preparing = false
    @State private var photoProblem: String?
    @State private var dictation = Dictation()
    @State private var addingCode: AddCodeSheet.Source?

    private var terminal: Bool { isTerminal(text, canRun: canRun) }
    private var attached: [PickedImage] { photos?.wrappedValue ?? [] }
    private var ready: Bool {
        guard !preparing else { return false }
        return !(terminal ? commandOf(text) : text).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (!terminal && (!attached.isEmpty || !held.isEmpty))
    }

    var body: some View {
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
            field
        }
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 27, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 27, style: .continuous).strokeBorder(terminal ? theme.accent.opacity(0.6) : .clear, lineWidth: 1.5))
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
        }
        .onDisappear { dictation.cancel() }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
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
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(theme.ink)
                .frame(width: 36, height: 36)
                .background(theme.raised, in: Circle())
        }
        .accessibilityLabel("Add photos or code")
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
        if !held.isEmpty, !asCommand {
            text = messageWith(held: held, text: text)
            held = []
        }
        send(asCommand)
    }

    /// The microphone: says the message instead of typing it. Red while it listens; a tap then stops it.
    private var mic: some View {
        Button {
            if dictation.listening {
                dictation.stop()
            } else {
                photoProblem = nil
                Task { await dictation.start(from: text) { text = $0 } }
            }
        } label: {
            Image(systemName: dictation.listening ? "waveform" : "mic")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(dictation.listening ? theme.onAccent : theme.ink)
                .symbolEffect(.variableColor.iterative, isActive: dictation.listening)
                .frame(width: 36, height: 36)
                .background(dictation.listening ? theme.del : theme.raised, in: Circle())
        }
        .accessibilityLabel(dictation.listening ? "Stop dictation" : "Dictate")
        .transition(.scale(scale: 0.6).combined(with: .opacity))
    }

    private var showsMic: Bool {
        !terminal && (dictation.listening || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private var field: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if !terminal {
                plus
                    .padding(.leading, 9)
                    .padding(.bottom, 9)
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
            TextField(dictation.listening ? (dictation.ready ? "Listening…" : "Getting ready…") : placeholder ?? (working ? "Add to what Claude is doing" : "Reply to Claude"), text: $text, axis: .vertical)
                .font(terminal ? .lantern(.mono) : .lantern(.body))
                .textInputAutocapitalization(terminal ? .never : .sentences)
                .autocorrectionDisabled(terminal)
                .lineLimit(1 ... 8)
                .focused($focused)
                .padding(.leading, terminal ? 16 : 2)
                .padding(.vertical, 16)
                .submitLabel(.return)
            if showsMic {
                mic
                    .padding(.bottom, 9)
            }
            Group {
                if ready || !working || terminal {
                    Button(action: sendAll) {
                        Image(systemName: terminal ? "return" : "arrow.up")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(ready ? theme.onAccent : theme.faint)
                            .frame(width: 36, height: 36)
                            .background(ready ? theme.accent : theme.raised, in: Circle())
                    }
                    .disabled(!ready)
                    // An iPad's keyboard sends as the Mac does.
                    .keyboardShortcut(.return, modifiers: .command)
                    .accessibilityLabel(terminal ? "Run" : working ? "Send after this turn" : "Send")
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                } else {
                    // While Claude works and nothing is written, the one saffron button is Stop.
                    Button(action: stop) {
                        RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                            .fill(theme.onAccent)
                            .frame(width: 12, height: 12)
                            .frame(width: 36, height: 36)
                            .background(theme.accent, in: Circle())
                            .overlay(Circle().strokeBorder(.white.opacity(0.35), lineWidth: 1))
                    }
                    .keyboardShortcut(".", modifiers: .command)
                    .accessibilityLabel("Stop")
                    .transition(.scale(scale: 0.6).combined(with: .opacity))
                }
            }
            .padding(.trailing, 9)
            .padding(.bottom, 9)
            .sensoryFeedback(.impact(weight: .light), trigger: ready)
        }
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
