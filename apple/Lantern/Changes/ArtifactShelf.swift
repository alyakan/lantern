import LanternDesign
import LanternStore
import LanternView
import SwiftUI

/// The artifacts of the chats' folders, kept while the app runs so the Threads page opens with them in place, and small pictures of
/// the pages among them.
@MainActor
@Observable
final class ArtifactShelf {
    static let shared = ArtifactShelf()
    private(set) var items: [String: [Artifact]] = [:]
    private(set) var pictures: [String: UIImage] = [:]
    /// The first words of the Markdown ones, which are drawn as text.
    private(set) var words: [String: String] = [:]
    /// The keys of both, oldest first: past `most` the oldest goes.
    private var order: [String] = []
    private static let most = 40

    /// Lists the folder again. A Mac that can't, or doesn't answer, leaves what was there.
    func load(_ slot: String, model: AppModel) async {
        #if DEBUG
            if Fixture.requested != nil {
                items[slot] = Fixture.artifactItems
                return
            }
        #endif
        guard model.sync.has("artifacts"), let fresh = try? await model.sync.artifacts(slot) else { return }
        if items[slot] != fresh { items[slot] = fresh }
    }

    func keep(_ picture: UIImage, for key: String) {
        pictures[key] = picture
        kept(key)
    }

    func keep(_ text: String, for key: String) {
        words[key] = text
        kept(key)
    }

    private func kept(_ key: String) {
        if !order.contains(key) { order.append(key) }
        while order.count > Self.most {
            let oldest = order.removeFirst()
            pictures[oldest] = nil
            words[oldest] = nil
        }
    }
}

/// Keeps a chat's artifacts on the shelf current: reads them when it comes, when the Mac is there to ask, and when Claude writes one.
/// A view of its own, so a page that shows them isn't drawn again for every word of the chat.
struct ShelfFollower: View {
    let slot: String
    @Environment(AppModel.self) private var model

    var body: some View {
        let ready = model.isConnected && model.sync.has("artifacts")
        Color.clear
            .task(id: "\(slot)|\(ready)|\(artifactEdits(model.sync.state.views[slot]))") { await ArtifactShelf.shared.load(slot, model: model) }
    }
}

struct OpenedArtifact: Identifiable {
    let artifact: Artifact
    var id: String { artifact.name }
}

/// One artifact in a sheet of its own.
struct ArtifactAlone: View {
    let slot: String
    let artifact: Artifact
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ArtifactView(slot: slot, artifact: artifact)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// An artifact as a card with the top of its page standing in it, and its name under it. A kind that isn't a page shows its sign.
struct ArtifactTile: View {
    let slot: String
    let artifact: Artifact
    var when: String?
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.overApp) private var overApp
    /// The page being drawn for its picture, and which picture that is.
    @State private var page: (key: String, html: String)?

    /// The width a page is laid out at before it is made small, as a phone would show it.
    private static let pageWidth: CGFloat = 390
    /// Past this a page is not read just for its picture.
    private static let most = 400_000

    private var key: String { "\(slot)|\(artifact.name)|\(artifact.modified)|\(artifact.size)|\(theme.palette)" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Color.clear
                .aspectRatio(1.6, contentMode: .fit)
                .overlay {
                    preview
                        .clipShape(UnevenRoundedRectangle(topLeadingRadius: 10, topTrailingRadius: 10, style: .continuous))
                        .padding([.top, .horizontal], 14)
                }
                .background(theme.card(overApp: overApp))
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
            HStack(spacing: 6) {
                Text(artifactHeading(artifact.name)).foregroundStyle(theme.ink2).lineLimit(1)
                if let when {
                    Spacer(minLength: 4)
                    Text(when).foregroundStyle(theme.muted)
                }
            }
            .font(.lantern(.footnote))
            .padding(.horizontal, 2)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(artifactFolder(artifact.name))\(artifactTitle(artifact.name)), \(artifact.kind.label)")
        .accessibilityHint("Opens it")
        .task(id: key) { await read() }
    }

    private var words: String? { ArtifactShelf.shared.words[key] }

    private var preview: some View {
        GeometryReader { box in
            let scale = box.size.width / Self.pageWidth
            let whole = CGSize(width: Self.pageWidth, height: box.size.height / max(scale, 0.01))
            ZStack(alignment: .topLeading) {
                // Drawn under the card's own face, and gone once its picture is taken.
                // (Only the page this picture is of: another artifact, or the other appearance, may have had this card before.)
                if let page, page.key == key, ArtifactShelf.shared.pictures[key] == nil {
                    ArtifactPage(html: page.html) { ArtifactShelf.shared.keep($0, for: page.key) }
                        .id(page.key)
                        .frame(width: whole.width, height: whole.height)
                        .scaleEffect(scale, anchor: .topLeading)
                        .frame(width: box.size.width, height: box.size.height, alignment: .topLeading)
                        .allowsHitTesting(false)
                }
                theme.ground
                if let picture = ArtifactShelf.shared.pictures[key] {
                    Image(uiImage: picture)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: box.size.width, height: box.size.height, alignment: .top)
                        .transition(.opacity)
                } else if let words {
                    MarkdownView(text: words)
                        // A small picture of the page: its own words don't grow with the reader's text size.
                        .dynamicTypeSize(.large)
                        .frame(width: whole.width - 40, alignment: .topLeading)
                        .padding(20)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(width: whole.width, height: whole.height, alignment: .topLeading)
                        .scaleEffect(scale, anchor: .topLeading)
                        .frame(width: box.size.width, height: box.size.height, alignment: .topLeading)
                        .allowsHitTesting(false)
                        .transition(.opacity)
                } else {
                    Image(systemName: artifact.kind.symbol)
                        .font(.system(size: 26, weight: .light))
                        .foregroundStyle(theme.muted)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .animation(.easeOut(duration: 0.25), value: ArtifactShelf.shared.pictures[key] != nil || words != nil)
        }
    }

    private func read() async {
        let key = key
        guard artifact.kind != .mermaid, artifact.size <= Self.most, ArtifactShelf.shared.pictures[key] == nil, words == nil, let text = await text(), !Task.isCancelled else { return }
        if artifact.kind == .markdown {
            ArtifactShelf.shared.keep(String(text.prefix(700)), for: key)
        } else {
            page = (key, artifactDocument(text, css: pageVariables(theme.palette)))
        }
    }

    private func text() async -> String? {
        #if DEBUG
            if Fixture.requested != nil { return Fixture.artifactText(artifact.name) }
        #endif
        return try? await model.sync.artifactRead(slot, artifact.name)
    }
}
