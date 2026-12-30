import LanternDesign
import LanternStore
import LanternSync
import LanternView
import SwiftUI
import WebKit

/// What the chat's folder keeps in `.lantern/artifacts/` on the Mac (pages, pictures, notes and diagrams Claude wrote to be
/// looked at), newest first as a grid of cards; a card opens it. Read-only. HTML and SVG are drawn with scripts off and nothing
/// loaded from anywhere, Markdown as the chat's own is, and a diagram as its source. The list is read again when Claude writes
/// to the folder.
struct ArtifactsSheet: View {
    let slot: String
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var items: [Artifact]?
    @State private var problem: String?
    @State private var asks = 0
    @State private var path: [Artifact] = []

    var body: some View {
        NavigationStack(path: $path) {
            TimelineView(.periodic(from: .now, by: 60)) { context in
                grid(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .navigationTitle("Artifacts")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .navigationDestination(for: Artifact.self) { a in
                ArtifactView(slot: slot, artifact: a)
            }
        }
        .task(id: "\(artifactEdits(model.sync.state.views[slot]))|\(asks)") { await load() }
    }

    @ViewBuilder
    private func grid(now: Int) -> some View {
        if let problem, items == nil {
            ContentUnavailableView {
                Label("Couldn't list the artifacts", systemImage: "exclamationmark.triangle")
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { asks += 1 }
            }
        } else if let items {
            if items.isEmpty {
                ContentUnavailableView {
                    Label("No artifacts yet", systemImage: "square.on.square.dashed")
                } description: {
                    Text(artifactsEmpty)
                }
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        Text(items.count == 1 ? "1 in this folder, newest first" : "\(items.count) in this folder, newest first")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.muted)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
                            ForEach(items) { a in
                                NavigationLink(value: a) { ArtifactCard(artifact: a, now: now) }
                                    .buttonStyle(.plain)
                            }
                        }
                    }
                    .padding(16)
                }
            }
        } else {
            ProgressView().tint(theme.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func load() async {
        #if DEBUG
            if Fixture.requested != nil {
                items = Fixture.artifactItems
                if let open = Fixture.openArtifact, path.isEmpty { path = [open] }
                return
            }
        #endif
        do {
            items = try await model.sync.artifacts(slot)
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
    }
}

/// A card: what its kind looks like (not the artifact itself, which is read only when opened), its name, its kind and when.
private struct ArtifactCard: View {
    let artifact: Artifact
    let now: Int
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Image(systemName: artifact.kind.symbol)
                .font(.system(size: 30, weight: .light))
                .foregroundStyle(artifact.kind == .html ? theme.accentInk : theme.ink2)
                .frame(maxWidth: .infinity)
                .frame(height: 88)
                .background(theme.raised)
            VStack(alignment: .leading, spacing: 5) {
                Text(artifactHeading(artifact.name))
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(1)
                HStack(spacing: 6) {
                    Text(artifact.kind.label.uppercased())
                        .font(.caption2.weight(.bold))
                        .tracking(0.3)
                        .foregroundStyle(artifact.kind == .html ? theme.accentInk : theme.ink2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(artifact.kind == .html ? theme.accentSoft : theme.raised, in: Capsule())
                    if artifact.modified > 0 {
                        Text(changedWhen(ago(artifact.modified, now: now)))
                            .font(.lantern(.caption))
                            .foregroundStyle(theme.muted)
                            .lineLimit(1)
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(artifactFolder(artifact.name))\(artifactTitle(artifact.name)), \(artifact.kind.label)")
        .accessibilityHint("Opens it")
    }
}

extension ArtifactKind {
    /// What a card shows for its kind.
    var symbol: String {
        switch self {
        case .html: "chart.bar.doc.horizontal"
        case .svg: "point.3.connected.trianglepath.dotted"
        case .markdown: "doc.richtext"
        case .mermaid: "flowchart"
        }
    }
}

/// One artifact, brought from the Mac when it opens (and again when Claude writes it again): in pieces when the Mac sends them,
/// so a page of any size comes and nothing else the two say waits behind it. How far it is shows once it has taken a moment;
/// leaving stops the asking, and Try again (or the connection coming back) carries on from the piece it had.
struct ArtifactView: View {
    let slot: String
    let artifact: Artifact
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var download = ArtifactDownload(device: thisDevice)
    /// Bumped by Try again.
    @State private var asks = 0
    /// It has taken more than about half a second.
    @State private var slow = false
    /// The words of notes or a diagram, in the parts they are drawn in.
    @State private var words: [TextPart]?
    /// The page of an HTML or SVG artifact that the web view has finished drawing, and whether it gave up on one.
    @State private var drawn: URL?
    @State private var tooHeavy = false

    private var stamp: String { "\(artifact.modified):\(artifact.size)" }
    private var isPage: Bool { artifact.kind == .html || artifact.kind == .svg }
    private var shows: Bool { isPage ? download.file != nil : words != nil }
    /// What a page has before the artifact in its file: its policy, and the sheet's colours in light and dark.
    private var head: String? { isPage ? artifactPageHead(css: sheetPageVariables(dark: DarkShade.saved.palette), pictures: true) : nil }
    /// Where the page's pictures come from. Only a Mac that lists "artifactpictures" links any.
    private var pictures: PagePictureSource {
        #if DEBUG
            if Fixture.requested != nil { return Fixture.pictureSource() }
        #endif
        return model.sync.pictureSource(slot)
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // The page's own colour (sheetPageVariables), so the page and its sheet are one surface.
            .background(theme.page(overApp: true).ignoresSafeArea())
            .navigationTitle(artifactHeading(artifact.name))
            .navigationBarTitleDisplayMode(.inline)
            // Cancelled when the page is left, which stops the asking; run again when the connection is back, which carries on.
            .task(id: "\(stamp):\(asks):\(model.isConnected)") { await load() }
            .task(id: "\(stamp):\(asks)") {
                slow = false
                guard (try? await Task.sleep(for: .milliseconds(500))) != nil else { return }
                slow = true
            }
            .task(id: download.file) { await readWords() }
    }

    @ViewBuilder private var content: some View {
        if tooHeavy {
            ContentUnavailableView {
                Label("Too much for this \(thisDevice)", systemImage: "exclamationmark.triangle")
            } description: {
                Text("This page takes more memory to draw than this \(thisDevice) has. It opens on your Mac.")
            } actions: {
                Button("Try again") {
                    tooHeavy = false
                    drawn = nil
                }
                .buttonStyle(.glassProminent)
                .tint(theme.accent)
                .foregroundStyle(theme.onAccent)
            }
        } else if shows {
            loaded
                // A newer one on its way, over the one being read.
                .safeAreaInset(edge: .top, spacing: 0) {
                    if download.isFetching, slow, download.total > 0 {
                        ArtifactBar(received: download.received, total: download.total).padding(.vertical, 6).frame(maxWidth: .infinity)
                    }
                }
        } else if let problem = download.problem {
            ContentUnavailableView {
                Label("Couldn't open it", systemImage: "exclamationmark.triangle")
            } description: {
                Text(problem)
                if download.received > 0 {
                    Text("Try again carries on from \(artifactProgress(download.received, of: download.total)).")
                }
            } actions: {
                Button("Try again") { asks += 1 }
                    .buttonStyle(.glassProminent)
                    .tint(theme.accent)
                    .foregroundStyle(theme.onAccent)
            }
        } else {
            VStack(spacing: 10) {
                if slow, download.total > 0 || sendsPieces {
                    ArtifactBar(received: download.received, total: download.total > 0 ? download.total : artifact.size)
                } else {
                    ProgressView().tint(theme.muted)
                }
                if slow, !model.isConnected {
                    Text("Waiting for your Mac…").font(.lantern(.footnote)).foregroundStyle(theme.muted)
                }
            }
        }
    }

    @ViewBuilder private var loaded: some View {
        if isPage, let page = download.file {
            VStack(spacing: 0) {
                Text(artifactWebNote)
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    // Said once above the page: at the largest sizes it would take the page's room.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                ArtifactPage(file: page, pictures: pictures, drawn: { drawn = page }, lost: { tooHeavy = true })
                    .overlay {
                        if drawn != page, slow { ProgressView().tint(theme.muted).accessibilityLabel("Drawing the page") }
                    }
            }
        } else if let words {
            if artifact.kind == .mermaid, words.count == 1 {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(artifactMermaidNote).font(.lantern(.callout)).foregroundStyle(theme.muted)
                        source(words[0].text)
                            .padding(12)
                            .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .padding(16)
                }
            } else {
                // Lazy, so long notes only lay out what is near.
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: artifact.kind == .mermaid ? 0 : 12) {
                        if artifact.kind == .mermaid {
                            Text(artifactMermaidNote).font(.lantern(.callout)).foregroundStyle(theme.muted).padding(.bottom, 10)
                        }
                        ForEach(words.indices, id: \.self) { i in
                            if words[i].plain { source(words[i].text) } else { MarkdownView(text: words[i].text) }
                        }
                    }
                    .padding(16)
                    .textSelection(.enabled)
                }
            }
        }
    }

    /// Words shown as they are written.
    private func source(_ text: String) -> some View {
        Text(text.hasSuffix("\n") ? String(text.dropLast()) : text)
            .font(.lantern(.mono))
            .foregroundStyle(theme.ink)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var sendsPieces: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("artifactpieces")
    }

    private func load() async {
        #if DEBUG
            if Fixture.requested != nil { return await download.fetch(Fixture.artifactSource(artifact.name), stamp: stamp, head: head) }
        #endif
        // Not connected: it waits, and this runs again when it is.
        guard model.isConnected else { return }
        await download.fetch(model.sync.artifactSource(slot, artifact.name), stamp: stamp, head: head)
    }

    /// Notes and a diagram's source, read into the parts they are drawn in (a page is drawn from the file as it is).
    private func readWords() async {
        guard !isPage, let file = download.file else { return }
        let diagram = artifact.kind == .mermaid
        let next = await Task.detached { artifactParts(file, diagram: diagram) }.value
        if !Task.isCancelled { words = next }
    }
}

/// The words in `file` in the parts they are drawn in: one, unless they are long.
nonisolated private func artifactParts(_ file: URL, diagram: Bool) -> [TextPart] {
    let text = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
    if text.utf8.count <= bigArtifactText { return [TextPart(text: text, plain: false)] }
    return diagram ? plainParts(text) : textParts(text)
}

/// How far an artifact on its way has come.
private struct ArtifactBar: View {
    let received: Int
    let total: Int
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        VStack(spacing: 8) {
            ProgressView(value: Double(min(received, total)), total: Double(max(total, 1)))
                .tint(theme.accent)
            Text(artifactProgress(received, of: total))
                .font(.lantern(.footnote))
                .monospacedDigit()
                .foregroundStyle(theme.muted)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: 260)
        .padding(.horizontal, 32)
        .animation(still ? nil : .linear(duration: 0.2), value: received)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading")
        .accessibilityValue(artifactProgressSpoken(received, of: total))
        .accessibilityAddTraits(.updatesFrequently)
    }
}

/// A page drawn with scripts off, in a store that keeps nothing, where nothing but the page itself may load: a link tapped in it
/// goes nowhere. The page's own policy says the same (artifactPolicy), so it holds even if one of these were missed.
struct ArtifactPage: UIViewRepresentable {
    /// The page's text, or the file it is in (a big one is never held whole): only that file may be read.
    enum Source: Equatable {
        case text(String)
        case file(URL)
    }

    let source: Source
    /// The pictures beside a page drawn from its file: with none, its links to them stay empty.
    private var pictures: PagePictureSource?
    /// Called once with a picture of the page's top, when the page is only drawn to be photographed (a card in the Threads page).
    var pictured: ((UIImage) -> Void)?
    /// Called when the page has been drawn, and when the web view gave up on it (too little memory).
    var drawn: (() -> Void)?
    var lost: (() -> Void)?

    init(html: String, pictured: ((UIImage) -> Void)? = nil) {
        source = .text(html)
        self.pictured = pictured
    }

    init(file: URL, pictures: PagePictureSource? = nil, drawn: @escaping () -> Void, lost: @escaping () -> Void) {
        source = .file(file)
        self.pictures = pictures
        self.drawn = drawn
        self.lost = lost
    }

    func makeCoordinator() -> Guard { Guard(pictured: pictured) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.dataDetectorTypes = []
        if let pictures {
            let handler = PictureHandler(source: pictures)
            handler.asked = { [weak coordinator = context.coordinator] in coordinator?.drawn?() }
            context.coordinator.pictures = handler
            config.setURLSchemeHandler(handler, forURLScheme: PictureHandler.scheme)
        }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.allowsLinkPreview = false
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.drawn = drawn
        context.coordinator.lost = lost
        guard context.coordinator.shown != source else { return }
        context.coordinator.shown = source
        context.coordinator.load(view)
    }

    static func dismantleUIView(_: WKWebView, coordinator: Guard) {
        coordinator.pictures?.stopAll()
    }

    final class Guard: NSObject, WKNavigationDelegate {
        var pictures: PictureHandler?
        var shown: Source?
        var drawn: (() -> Void)?
        var lost: (() -> Void)?
        private let pictured: ((UIImage) -> Void)?
        /// When the web view's process last ended under this page, and how many times it was drawn again after.
        private var died: ContinuousClock.Instant?
        private var redrawn = 0
        var clock: () -> ContinuousClock.Instant = { .now }

        init(pictured: ((UIImage) -> Void)?) {
            self.pictured = pictured
        }

        func load(_ view: WKWebView) {
            switch shown {
            case let .text(html): view.loadHTMLString(html, baseURL: nil)
            case let .file(url): view.loadFileURL(url, allowingReadAccessTo: url)
            case nil: break
            }
        }

        func webView(_ webView: WKWebView, didFinish _: WKNavigation!) {
            drawn?()
            guard let pictured else { return }
            Task { @MainActor [weak webView] in
                // Loaded isn't drawn yet: an empty picture, or none, is taken again a moment later, and a longer one each time (ten
                // seconds in all, for a busy phone).
                for turn in 1 ... 11 {
                    try? await Task.sleep(for: .milliseconds(150 * turn))
                    guard let webView else { return }
                    if let image = try? await webView.takeSnapshot(configuration: nil), Self.hasInk(image) { return pictured(image) }
                }
            }
        }

        /// Drawn again: iOS also ends it for an app in the background. Twice within a minute, or a fourth time, is the page's doing.
        func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
            // What the old process asked for is nobody's now.
            pictures?.stopAll()
            let now = clock()
            if redrawn >= 3 || died.map({ now - $0 < .seconds(60) }) == true {
                lost?()
            } else {
                redrawn += 1
                load(view)
            }
            died = now
        }

        /// Whether anything is drawn in a picture of a page (a page has no background of its own, so an empty one is clear).
        private static func hasInk(_ image: UIImage) -> Bool {
            let side = 24
            var alpha = [UInt8](repeating: 0, count: side * side)
            guard let cg = image.cgImage, let small = CGContext(data: &alpha, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue) else { return false }
            small.draw(cg, in: CGRect(x: 0, y: 0, width: side, height: side))
            return alpha.contains { $0 > 0 }
        }

        func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url else { return .cancel }
            if case let .file(page) = shown { return isOwnPage(url, file: page) ? .allow : .cancel }
            return isOwnPage(url.absoluteString) ? .allow : .cancel
        }
    }
}

/// Claude writing a page is an edit of a file in the artifacts folder: the list is read again when those change.
func artifactEdits(_ view: ChatView?) -> String {
    changedFiles(view?.items ?? [])
        .filter { $0.path.contains("/.lantern/artifacts/") }
        .map { "\($0.path):\($0.added):\($0.removed)" }
        .joined(separator: "|")
}
