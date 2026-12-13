import LanternDesign
import LanternStore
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
            .background(theme.ground)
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
        .task(id: "\(edits)|\(asks)") { await load() }
    }

    /// Claude writing a page is an edit of a file in the artifacts folder: the list is read again when those change.
    private var edits: String {
        changedFiles(model.sync.state.views[slot]?.items ?? [])
            .filter { $0.path.contains("/.lantern/artifacts/") }
            .map { "\($0.path):\($0.added):\($0.removed)" }
            .joined(separator: "|")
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

/// One artifact, read from the Mac when it opens (and again when Claude writes it again).
private struct ArtifactView: View {
    let slot: String
    let artifact: Artifact
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var text: String?
    @State private var problem: String?
    @State private var asks = 0

    var body: some View {
        content
            .background(theme.ground)
            .navigationTitle(artifactHeading(artifact.name))
            .navigationBarTitleDisplayMode(.inline)
            .task(id: "\(artifact.modified):\(artifact.size):\(asks)") { await load() }
    }

    @ViewBuilder private var content: some View {
        if let problem, text == nil {
            ContentUnavailableView {
                Label("Couldn't open it", systemImage: "exclamationmark.triangle")
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { asks += 1 }
            }
        } else if let text {
            switch artifact.kind {
            case .html, .svg:
                VStack(spacing: 0) {
                    Text(artifactWebNote)
                        .font(.lantern(.caption))
                        .foregroundStyle(theme.muted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 6)
                    ArtifactPage(html: artifactDocument(text, css: pageVariables(theme.palette)))
                }
            case .markdown:
                ScrollView {
                    MarkdownView(text: text).padding(16).textSelection(.enabled)
                }
            case .mermaid:
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(artifactMermaidNote).font(.lantern(.callout)).foregroundStyle(theme.muted)
                        Text(text)
                            .font(.lantern(.mono))
                            .foregroundStyle(theme.ink)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(theme.codeBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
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
                text = Fixture.artifactText(artifact.name)
                return
            }
        #endif
        do {
            text = try await model.sync.artifactRead(slot, artifact.name)
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
    }
}

/// A page drawn with scripts off, in a store that keeps nothing, where nothing but the page itself may load: a link tapped in it
/// goes nowhere. The page's own policy says the same (artifactPolicy), so it holds even if one of these were missed.
private struct ArtifactPage: UIViewRepresentable {
    let html: String

    func makeCoordinator() -> Guard { Guard() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.dataDetectorTypes = []
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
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

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            isOwnPage(action.request.url?.absoluteString ?? "") ? .allow : .cancel
        }
    }
}
