import LanternDesign
import LanternView
import SwiftUI
import WebKit

/// Draws diagrams for the chat in one hidden web view that keeps the bundled mermaid loaded (Chat/Diagram: mermaid 11.17.2,
/// the version the Mac draws with, MIT). Each drawing comes back as a picture for the chat and as SVG for full screen, and is
/// kept, so a diagram scrolled past and back is shown at once rather than drawn again.
@MainActor
final class DiagramRenderer: NSObject, WKNavigationDelegate {
    static let shared = DiagramRenderer()

    struct Drawn {
        let image: UIImage
        let svg: String
        let size: CGSize
    }

    enum Outcome {
        case drawn(Drawn)
        case failed(String)
    }

    private final class Box {
        let drawn: Drawn
        init(_ drawn: Drawn) { self.drawn = drawn }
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
    private var web: WKWebView?
    private var loaded: CheckedContinuation<Void, Error>?
    private var ready: Task<Void, Error>?

    static func key(_ kind: DiagramKind, _ source: String, _ palette: Palette) -> String {
        "\(kind.rawValue):\(palette == .dark ? "d" : "l"):\(source)"
    }

    func cached(_ key: String) -> Outcome? {
        if let box = pictures.object(forKey: key as NSString) { return .drawn(box.drawn) }
        return failures[key].map(Outcome.failed)
    }

    func knownSize(_ key: String) -> CGSize? { sizes[key] }

    /// Draws a diagram (or gives back the drawing kept from before), its picture at `scale` pixels to a point.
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

    private func render(_ kind: DiagramKind, _ source: String, palette: Palette, scale: CGFloat, key: String) async -> Outcome {
        do {
            let web = try await page()
            let result = try await web.callAsyncJavaScript(
                "return await lanternDraw(kind, source, vars, dark, maxPoints, scale, maxPixels)",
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
                contentWorld: .page
            )
            guard let dict = result as? [String: Any],
                  let png = dict["png"] as? String, let svg = dict["svg"] as? String,
                  let w = (dict["w"] as? NSNumber)?.doubleValue, let h = (dict["h"] as? NSNumber)?.doubleValue,
                  let comma = png.firstIndex(of: ","), let data = Data(base64Encoded: String(png[png.index(after: comma)...])),
                  let picture = UIImage(data: data)?.cgImage
            else { throw DiagramError.message("The drawing came back empty.") }
            let size = CGSize(width: w, height: h)
            // At the scale that makes it the drawing's own size in points.
            let image = UIImage(cgImage: picture, scale: Double(picture.width) / max(w, 1), orientation: .up)
            let drawn = Drawn(image: image, svg: svg, size: size)
            keep(size, for: key, in: &sizes)
            pictures.setObject(Box(drawn), forKey: key as NSString, cost: picture.width * picture.height * 4)
            return .drawn(drawn)
        } catch {
            let message = Self.message(error)
            // Mermaid saying the source is wrong is kept; the renderer going away is tried again next time it's shown.
            if (error as? WKError)?.code == .javaScriptExceptionOccurred {
                keep(message, for: key, in: &failures)
            }
            return .failed(message)
        }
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

    /// The hidden page, with mermaid loaded: made the first time a diagram is drawn, and again if its process went away.
    private func page() async throws -> WKWebView {
        if let ready, let web {
            try await ready.value
            return web
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.suppressesIncrementalRendering = true
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: config)
        web.navigationDelegate = self
        self.web = web
        let task = Task {
            guard let url = Bundle.main.url(forResource: "diagram-renderer", withExtension: "html") else {
                throw DiagramError.message("The diagram renderer isn't in the app.")
            }
            try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
                self.loaded = done
                web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
            }
        }
        ready = task
        do {
            try await task.value
        } catch {
            ready = nil
            self.web = nil
            throw error
        }
        return web
    }

    func webView(_: WKWebView, didFinish _: WKNavigation!) {
        loaded?.resume()
        loaded = nil
    }

    func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) {
        loaded?.resume(throwing: error)
        loaded = nil
    }

    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
        loaded?.resume(throwing: error)
        loaded = nil
    }

    /// Only the renderer's own page loads in it.
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, url.isFileURL, url.lastPathComponent == "diagram-renderer.html" else { return .cancel }
        return .allow
    }

    func webViewWebContentProcessDidTerminate(_: WKWebView) {
        web = nil
        ready = nil
        loaded?.resume(throwing: DiagramError.message("The diagram renderer stopped."))
        loaded = nil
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
        .task(id: key) {
            if let hit = DiagramRenderer.shared.cached(key) {
                outcome = (key, hit)
                return
            }
            // A diagram still being written is drawn once it stops changing, so half a diagram isn't a failure.
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            let result = await DiagramRenderer.shared.draw(kind, code.text, palette: theme.palette, scale: displayScale)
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
        var id: String { drawn.svg }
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
        case .failed:
            VStack(alignment: .leading, spacing: 0) {
                Label(diagramFailedNote, systemImage: "exclamationmark.triangle")
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.muted)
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
            DiagramPage(html: diagramViewerPage(svg: drawn.svg, size: drawn.size, background: theme.palette.codeBackground.hex))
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
    let html: String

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
        guard context.coordinator.shown != html else { return }
        context.coordinator.shown = html
        view.loadHTMLString(html, baseURL: nil)
    }

    final class Guard: NSObject, WKNavigationDelegate {
        var shown: String?

        func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            isOwnPage(action.request.url?.absoluteString ?? "") ? .allow : .cancel
        }
    }
}
