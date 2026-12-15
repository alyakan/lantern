import LanternDesign
import LanternView
import SwiftUI
import WebKit

/// Draws diagrams for the chat in one hidden web view that keeps the bundled mermaid loaded (the Diagram folder: mermaid 11.17.2,
/// the version the Mac draws with, MIT). Each drawing comes back as a picture for the chat and as SVG for full screen, and is
/// kept, so a diagram scrolled past and back is shown at once rather than drawn again.
///
/// Drawings go one at a time (SerialLine), each given diagramDrawLimit: one that takes longer is remembered as too heavy, and the
/// page is thrown away (with its queue), so the next diagram gets a fresh one. If the page's process dies, what was being drawn
/// fails without being remembered, and is drawn again on the next page.
@MainActor
final class DiagramRenderer: NSObject, WKNavigationDelegate {
    static let shared = DiagramRenderer()

    struct Drawn {
        let key: String
        let image: UIImage
        let svg: String
        let size: CGSize
    }

    enum Outcome {
        case drawn(Drawn)
        /// `lasting`: the source itself can't be drawn (mermaid's error, too large, too heavy), so it is remembered. Otherwise the
        /// renderer failed, and the diagram can be tried again.
        case failed(String, lasting: Bool)
    }

    private final class Box {
        let drawn: Drawn
        init(_ drawn: Drawn) { self.drawn = drawn }
    }

    /// What the page hands back, before it becomes a picture.
    private struct Raw: Sendable {
        let png: String
        let svg: String
        let w: Double
        let h: Double
    }

    /// One hidden page: its web view and its loading.
    private final class Page {
        let web: WKWebView
        var ready: Task<Void, Error>?
        init(_ web: WKWebView) { self.web = web }
    }

    /// Pictures, let go of under memory pressure (each costs its bytes).
    private let pictures: NSCache<NSString, Box> = {
        let cache = NSCache<NSString, Box>()
        cache.totalCostLimit = 96 * 1024 * 1024
        return cache
    }()

    /// What couldn't be drawn, and each drawing's size (kept after its picture goes, so its place in the chat keeps its height).
    private var failures: [String: String] = [:]
    private var sizes: [String: CGSize] = [:]
    private var drawing: [String: Task<Outcome, Never>] = [:]
    private let line = SerialLine()
    private var current: Page?
    /// What each page's load and draw are waiting for, by its web view, so a page that dies fails only its own.
    private var loading: [ObjectIdentifier: @MainActor (Result<Void, Error>) -> Void] = [:]
    private var calling: [ObjectIdentifier: @MainActor (Result<Raw, Error>) -> Void] = [:]

    static func key(_ kind: DiagramKind, _ source: String, _ palette: Palette) -> String {
        diagramKey(kind, source: source, dark: palette == .dark)
    }

    func cached(_ key: String) -> Outcome? {
        if let box = pictures.object(forKey: key as NSString) { return .drawn(box.drawn) }
        return failures[key].map { .failed($0, lasting: true) }
    }

    func knownSize(_ key: String) -> CGSize? { sizes[key] }

    /// Draws a diagram (or gives back what was kept from before), its picture at `scale` pixels to a point.
    func draw(_ kind: DiagramKind, _ source: String, palette: Palette, scale: CGFloat) async -> Outcome {
        let key = Self.key(kind, source, palette)
        if let hit = cached(key) { return hit }
        if let running = drawing[key] { return await running.value }
        let task = Task { await self.render(kind, source, palette: palette, scale: scale, key: key) }
        drawing[key] = task
        let outcome = await task.value
        drawing[key] = nil
        return outcome
    }

    /// A reply being written makes a new source with each word, so what is kept about sources is let go of past a few hundred.
    private func keep<Value>(_ value: Value, for key: String, in table: inout [String: Value]) {
        if table.count >= 300 { table.removeAll(keepingCapacity: true) }
        table[key] = value
    }

    private func lasting(_ message: String, _ key: String) -> Outcome {
        keep(message, for: key, in: &failures)
        return .failed(message, lasting: true)
    }

    private func render(_ kind: DiagramKind, _ source: String, palette: Palette, scale: CGFloat, key: String) async -> Outcome {
        if diagramTooLarge(source) { return lasting("It's too large to draw.", key) }
        do {
            let raw: Raw = try await line.run {
                let page = try await self.page()
                do {
                    var script = "return await lanternDraw(kind, source, vars, dark, maxPoints, scale, maxPixels)"
                    #if DEBUG
                        // `-fixture chat -at diagram-stall`: a block marked `%% stall` hangs the page, as a very heavy one would.
                        if Fixture.at == "diagram-stall", source.contains("%% stall") { script = "while (true) {}" }
                    #endif
                    return try await timed(limit: diagramDrawLimit) { finish in
                        self.calling[ObjectIdentifier(page.web)] = finish
                        page.web.callAsyncJavaScript(
                            script,
                            arguments: [
                                "kind": kind.rawValue,
                                "source": source,
                                "vars": mermaidThemeVariables(palette),
                                "dark": palette == .dark,
                                // The widest a chat column gets (an iPad's), at the screen's scale, and at most 4 million pixels.
                                "maxPoints": 900,
                                "scale": Double(max(scale, 1)),
                                "maxPixels": 4_000_000,
                            ],
                            in: nil,
                            in: .page
                        ) { result in finish(result.flatMap(Self.raw)) }
                    }
                } catch is TimedOut {
                    // Still drawing: the page is stuck on it, so a fresh one takes the next diagram.
                    self.drop(page.web, because: "The diagram renderer was restarted.")
                    throw TimedOut()
                }
            }
            guard let comma = raw.png.firstIndex(of: ","),
                  let data = Data(base64Encoded: String(raw.png[raw.png.index(after: comma)...])),
                  let picture = UIImage(data: data)?.cgImage
            else { throw DiagramError.message("The drawing came back empty.") }
            let size = CGSize(width: raw.w, height: raw.h)
            // At the scale that makes it the drawing's own size in points.
            let image = UIImage(cgImage: picture, scale: Double(picture.width) / max(raw.w, 1), orientation: .up)
            let drawn = Drawn(key: key, image: image, svg: raw.svg, size: size)
            keep(size, for: key, in: &sizes)
            pictures.setObject(Box(drawn), forKey: key as NSString, cost: picture.width * picture.height * 4)
            return .drawn(drawn)
        } catch is TimedOut {
            return lasting("It took too long to draw.", key)
        } catch {
            let message = Self.message(error)
            // Mermaid saying the source is wrong is kept; the renderer failing is tried again.
            if (error as? WKError)?.code == .javaScriptExceptionOccurred { return lasting(message, key) }
            return .failed(message, lasting: false)
        }
    }

    private static func raw(_ value: Any) -> Result<Raw, Error> {
        guard let dict = value as? [String: Any],
              let png = dict["png"] as? String, let svg = dict["svg"] as? String,
              let w = (dict["w"] as? NSNumber)?.doubleValue, let h = (dict["h"] as? NSNumber)?.doubleValue
        else { return .failure(DiagramError.message("The drawing came back empty.")) }
        return .success(Raw(png: png, svg: svg, w: w, h: h))
    }

    private enum DiagramError: LocalizedError {
        case message(String)
        var errorDescription: String? { if case let .message(m) = self { m } else { nil } }
    }

    private static func message(_ error: Error) -> String {
        let info = (error as NSError).userInfo
        let text = info["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
        return text.split(separator: "\n").first.map(String.init) ?? text
    }

    /// The hidden page, with mermaid loaded: made the first time a diagram is drawn, and again after one was thrown away. Only
    /// what is still the current page is ever cleared, so a page that failed can't take a newer one with it.
    private func page() async throws -> Page {
        if let page = current {
            do {
                try await page.ready?.value
                return page
            } catch is TimedOut {
                drop(page.web, because: "The diagram renderer took too long to start.")
                throw DiagramError.message("The diagram renderer took too long to start.")
            } catch {
                drop(page.web, because: Self.message(error))
                throw error
            }
        }
        guard let folder = Bundle.main.url(forResource: "Diagram", withExtension: nil),
              case let url = folder.appending(path: "diagram-renderer.html"),
              FileManager.default.fileExists(atPath: url.path(percentEncoded: false))
        else { throw DiagramError.message("The diagram renderer isn't in the app.") }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.suppressesIncrementalRendering = true
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: config)
        web.navigationDelegate = self
        let page = Page(web)
        current = page
        let ready = Task { @MainActor in
            let _: Void = try await timed(limit: diagramLoadLimit) { finish in
                self.loading[ObjectIdentifier(web)] = finish
                // It may read only its own folder: the page, its script and mermaid.
                web.loadFileURL(url, allowingReadAccessTo: folder)
            }
        }
        page.ready = ready
        do {
            try await ready.value
        } catch is TimedOut {
            // A page slow to load isn't the diagram's fault: it's tried again, not kept as too long to draw.
            drop(web, because: "The diagram renderer took too long to start.")
            throw DiagramError.message("The diagram renderer took too long to start.")
        } catch {
            drop(web, because: Self.message(error))
            throw error
        }
        return page
    }

    /// Lets a page go: it stops being the current one (if it still is), and what waits on it fails, to be tried again.
    private func drop(_ web: WKWebView, because reason: String) {
        if current?.web === web { current = nil }
        let id = ObjectIdentifier(web)
        loading.removeValue(forKey: id)?(.failure(DiagramError.message(reason)))
        calling.removeValue(forKey: id)?(.failure(DiagramError.message(reason)))
        web.navigationDelegate = nil
        web.stopLoading()
    }

    func webView(_ web: WKWebView, didFinish _: WKNavigation!) {
        loading.removeValue(forKey: ObjectIdentifier(web))?(.success(()))
    }

    func webView(_ web: WKWebView, didFail _: WKNavigation!, withError error: Error) {
        drop(web, because: Self.message(error))
    }

    func webView(_ web: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
        drop(web, because: Self.message(error))
    }

    /// Only the renderer's own page loads in it.
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, url.isFileURL, url.lastPathComponent == "diagram-renderer.html" else { return .cancel }
        return .allow
    }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
        drop(web, because: "The diagram renderer stopped.")
    }
}

/// A fenced diagram in a reply, drawn: a tap opens it full screen to pinch and move around; the code button shows its source
/// (selectable, as code is), and Copy copies the source. One that can't be drawn shows its code under a line saying so.
struct DiagramBlockView: View {
    let code: CodeBlock
    let kind: DiagramKind
    /// Set in the chat: the source can be selected where it is (see MarkdownView.message).
    var message: String?
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.displayScale) private var displayScale
    @State private var outcome: (key: String, value: DiagramRenderer.Outcome)?
    @State private var showSource = false
    @State private var expanded: DiagramRenderer.Drawn?
    @State private var copied = false
    /// Bumped by Try again, after the renderer itself failed.
    @State private var attempt = 0

    private var key: String { DiagramRenderer.key(kind, code.text, theme.palette) }

    var body: some View {
        let key = key
        let shown = outcome?.key == key ? outcome?.value : DiagramRenderer.shared.cached(key)
        VStack(alignment: .leading, spacing: 0) {
            header(shown)
            Rectangle().fill(theme.line).frame(height: 1)
            content(shown, key: key)
        }
        .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        .task(id: "\(key):\(attempt)") {
            if let hit = DiagramRenderer.shared.cached(key) {
                outcome = (key, hit)
                return
            }
            if attempt > 0 { outcome = nil }
            // A diagram still being written is drawn once it stops changing, so half a diagram isn't a failure.
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            var result = await DiagramRenderer.shared.draw(kind, code.text, palette: theme.palette, scale: displayScale)
            // The renderer failed (its page died, or was thrown away for another diagram): once more, on a fresh page.
            if case .failed(_, lasting: false) = result, !Task.isCancelled {
                result = await DiagramRenderer.shared.draw(kind, code.text, palette: theme.palette, scale: displayScale)
            }
            guard !Task.isCancelled else { return }
            outcome = (key, result)
            #if DEBUG
                // `-fixture chat -at diagram-full`: the first diagram opens full screen once it is drawn.
                if Fixture.at == "diagram-full", code.text.hasPrefix("flowchart"), case let .drawn(drawn) = result { expanded = drawn }
                // `-at diagram-source`: the sequence diagram shows its source.
                if Fixture.at == "diagram-source", code.text.hasPrefix("sequenceDiagram") { showSource = true }
            #endif
        }
        .fullScreenCover(item: Binding(get: { expanded.map(Expanded.init) }, set: { expanded = $0?.drawn })) { item in
            DiagramScreen(drawn: item.drawn, source: code.text).themed()
        }
    }

    private struct Expanded: Identifiable {
        let drawn: DiagramRenderer.Drawn
        var id: String { drawn.key }
    }

    private func header(_ shown: DiagramRenderer.Outcome?) -> some View {
        HStack(spacing: 4) {
            Text(kind == .svg ? "SVG" : "Diagram")
                .font(.lantern(.caption).monospaced())
                .foregroundStyle(theme.muted)
                .lineLimit(1)
            Spacer(minLength: 8)
            if case let .drawn(drawn) = shown {
                iconButton(showSource ? "flowchart" : "chevron.left.forwardslash.chevron.right", label: showSource ? "Show diagram" : "Show source") {
                    showSource.toggle()
                }
                iconButton("arrow.up.left.and.arrow.down.right", label: "Open full screen") { expanded = drawn }
            }
            iconButton(copied ? "checkmark" : "doc.on.doc", label: copied ? "Copied" : "Copy source", tint: copied ? theme.done : nil) {
                UIPasteboard.general.string = code.text
                copied = true
                Task {
                    try? await Task.sleep(for: .seconds(1.5))
                    copied = false
                }
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .padding(.vertical, 4)
    }

    private func iconButton(_ symbol: String, label: String, tint: Color? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(tint ?? theme.muted)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 28, height: 24)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    @ViewBuilder private func content(_ shown: DiagramRenderer.Outcome?, key: String) -> some View {
        switch shown {
        case let .drawn(drawn) where !showSource:
            DiagramFit(natural: drawn.size) {
                Image(uiImage: drawn.image)
                    .resizable()
                    .interpolation(.high)
                    .accessibilityLabel(kind == .svg ? "Drawing" : "Diagram")
                    .accessibilityHint("Opens it full screen")
                    .accessibilityAddTraits(.isButton)
            }
            .padding(12)
            .contentShape(Rectangle())
            .onTapGesture { expanded = drawn }
        case .drawn:
            source
        case let .failed(_, lasting):
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Label(diagramFailedNote, systemImage: "exclamationmark.triangle")
                        .font(.lantern(.caption))
                        .foregroundStyle(theme.muted)
                    if !lasting {
                        // Not the diagram's fault: it may draw next time.
                        Button("Try again") { attempt += 1 }
                            .font(.lantern(.caption).weight(.semibold))
                            .foregroundStyle(theme.accentInk)
                            .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 10)
                source
            }
        case nil:
            // While it's drawn: the room it will take, if it was drawn before.
            DiagramFit(natural: DiagramRenderer.shared.knownSize(key) ?? CGSize(width: 320, height: 120)) {
                ProgressView().tint(theme.muted)
            }
            .padding(12)
            .accessibilityLabel("Drawing the diagram")
        }
    }

    private var source: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            if let message {
                SelectableText(text: ProseStyle(theme: theme, size: size).code(code.text), message: message, noWrap: true)
                    .padding(12)
            } else {
                Text(code.text)
                    .font(.lantern(.mono))
                    .foregroundStyle(theme.ink)
                    .fixedSize(horizontal: true, vertical: true)
                    .padding(12)
            }
        }
    }
}

/// Lays its one view out at a diagram's size made to fit the width it's given (see diagramFit), centred.
private struct DiagramFit: Layout {
    let natural: CGSize

    func sizeThatFits(proposal: ProposedViewSize, subviews _: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? natural.width
        let fit = diagramFit(natural, width: width, maxHeight: diagramMaxHeight)
        return CGSize(width: width.isFinite ? width : fit.width, height: fit.height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let fit = diagramFit(natural, width: bounds.width, maxHeight: diagramMaxHeight)
        subviews.first?.place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center, proposal: ProposedViewSize(fit))
    }
}

/// A diagram full screen: pinch to zoom, drag to move, Done to go back; the menu copies its source.
private struct DiagramScreen: View {
    let drawn: DiagramRenderer.Drawn
    let source: String
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            DiagramPage(drawn: drawn, background: theme.palette.codeBackground.hex)
                .ignoresSafeArea(edges: .bottom)
                .background(theme.codeBackground)
                .navigationTitle("Diagram")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Menu {
                            Button("Copy Source", systemImage: "doc.on.doc") { UIPasteboard.general.string = source }
                        } label: {
                            Image(systemName: "ellipsis")
                        }
                        .accessibilityLabel("More")
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                    }
                }
        }
    }
}

/// The diagram's page: scripts off, nothing kept, nothing but the page itself may load, and the web view's own pinch zoom.
private struct DiagramPage: UIViewRepresentable {
    let drawn: DiagramRenderer.Drawn
    let background: String

    func makeCoordinator() -> Guard { Guard() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.dataDetectorTypes = []
        config.ignoresViewportScaleLimits = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsLinkPreview = false
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        // The page is made, and loaded, only when the diagram or its colour changes.
        let shown = "\(drawn.key):\(background)"
        guard context.coordinator.shown != shown else { return }
        context.coordinator.shown = shown
        view.loadHTMLString(diagramViewerPage(svg: drawn.svg, size: drawn.size, background: background), baseURL: nil)
    }

    final class Guard: NSObject, WKNavigationDelegate {
        var shown: String?

        func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            isOwnPage(action.request.url?.absoluteString ?? "") ? .allow : .cancel
        }
    }
}
