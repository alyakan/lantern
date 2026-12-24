import LanternProtocol
import LanternStore
import LanternView
import SwiftUI
import UIKit

/// Claude shows 2 to 4 pictures of one screen (show_variations): swipe through them, tap a spot on any picture to point at it, then
/// Use one, ask for a Mix (it needs words), or say Not these. The pictures are fetched one at a time by their place in the card;
/// the answer is Shape.swift's JSON. With Reduce Motion on, pages and the pin appear without moving.
struct VariationsForm: View {
    let slot: String
    let requestId: String
    let view: VariationsView
    let sending: Bool
    let send: (_ message: String, _ words: String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var draft: VariationsDraft
    @State private var loader: PictureLoader
    /// The picture open full size (its place in the card), when one is.
    @State private var viewing: Int?
    @FocusState private var noteFocused: Bool

    init(slot: String, requestId: String, view: VariationsView, sending: Bool, send: @escaping (String, String) -> Void) {
        self.slot = slot
        self.requestId = requestId
        self.view = view
        self.sending = sending
        self.send = send
        var start = VariationsDraft(view: view)
        #if DEBUG
            // `-fixture review -at v1-point`: a spot already pointed at, for its screenshot.
            if Fixture.at == "v1-point" { start.tap(version: 0, container: CGSize(width: 390, height: 520), image: CGSize(width: 390, height: 520), at: CGPoint(x: 250, y: 330)) }
        #endif
        _draft = State(initialValue: start)
        _loader = State(initialValue: PictureLoader(count: view.versions.count))
        #if DEBUG
            // `-at v1-viewer` (or `v1-viewer-2`): the full-size viewer already open, for its screenshot.
            if let at = Fixture.at, at.contains("viewer") { _viewing = State(initialValue: Fixture.viewerStart) }
        #endif
    }

    /// What the viewer shows of each version: its name and note, and the shape its placeholder has before its picture comes.
    private var items: [PictureItem] {
        view.versions.enumerated().map { PictureItem(id: $0.offset, label: $0.element.label, note: $0.element.note, size: $0.element.size) }
    }

    private var viewer: some View {
        PictureViewer(items: items, loader: loader, start: viewing ?? draft.shown, pick: { index in
            viewing = nil
            draft.show(index)
            go(.use)
        }, picking: sending, onPage: { draft.show($0) })
            .themed()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            TabView(selection: Binding(get: { draft.shown }, set: { draft.show($0) })) {
                ForEach(Array(view.versions.enumerated()), id: \.offset) { index, version in
                    page(index, version).tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .always))
            // A page style keeps what it first drew: a picture that lands in its first frame would be missed, so it is rebuilt as they arrive (the shown page is the draft's, so it stays).
            .id(loader.images.count)
            .indexViewStyle(.page(backgroundDisplayMode: .never))
            .frame(height: 440)
            .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: draft.shown)

            VStack(alignment: .leading, spacing: 2) {
                Text(view.versions[draft.shown].label).font(.lantern(.body).weight(.semibold)).foregroundStyle(theme.ink)
                if !view.versions[draft.shown].note.isEmpty {
                    Text(view.versions[draft.shown].note).font(.lantern(.callout)).foregroundStyle(theme.muted)
                }
            }
            .copies([("Copy", [view.versions[draft.shown].label, view.versions[draft.shown].note].filter { !$0.isEmpty }.joined(separator: "\n"))], margin: 10)

            if let point = draft.point {
                HStack(spacing: 6) {
                    Text("You pointed at \(view.versions[point.variation].label).").font(.lantern(.footnote)).foregroundStyle(theme.ink2)
                    Button("Clear the spot") { withAnimation(reduceMotion ? nil : .smooth) { draft.clearPoint() } }
                        .font(.lantern(.footnote).weight(.semibold))
                        .foregroundStyle(theme.accentInk)
                }
            } else {
                Text("Tap a spot on a picture to point at it.").font(.lantern(.footnote)).foregroundStyle(theme.faint)
            }

            TextField("Add a note for Claude (optional)", text: $draft.note, axis: .vertical)
                .font(.lantern(.callout))
                .lineLimit(1 ... 5)
                .focused($noteFocused)
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(draft.note.isEmpty ? theme.line : theme.accent, lineWidth: draft.note.isEmpty ? 0.5 : 1.5))

            if let hint = draft.hint {
                Label(hint, systemImage: "exclamationmark.circle").font(.lantern(.footnote)).foregroundStyle(theme.del)
            }

            VStack(spacing: 6) {
                Button {
                    go(.use)
                } label: {
                    Text("Use \(view.versions[draft.shown].label)")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(theme.accent, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(sending)
                HStack(spacing: 18) {
                    QuietAction(label: "Mix…", disabled: sending) {
                        if draft.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { noteFocused = true }
                        go(.mix)
                    }
                    QuietAction(label: "Not these", disabled: sending) { go(.none) }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .task(id: requestId) { await load() }
        .retriesWhenConnected(loader)
        .fullScreenCover(isPresented: Binding(get: { viewing != nil }, set: { if !$0 { viewing = nil } })) { viewer }
    }

    /// One version: its picture fitted whole into the page, a tap on it points, and the pin shows where.
    private func page(_ index: Int, _ version: Version) -> some View {
        GeometryReader { geo in
            ZStack {
                if let image = loader.images[index] {
                    let size = version.width > 0 && version.height > 0 ? version.size : image.size
                    let frame = fittedRect(container: geo.size, image: size)
                    RoundedRectangle(cornerRadius: 18, style: .continuous).fill(theme.surface)
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .frame(width: geo.size.width, height: geo.size.height)
                        .contentShape(Rectangle())
                        .gesture(SpatialTapGesture().onEnded { tap in
                            withAnimation(reduceMotion ? nil : .smooth(duration: 0.2)) {
                                draft.tap(version: index, container: geo.size, image: size, at: tap.location)
                            }
                        })
                        .accessibilityLabel(version.label)
                        .accessibilityHint("Double tap to point at a spot")
                    if let point = draft.point, point.variation == index {
                        Circle()
                            .fill(theme.accent)
                            .overlay(Circle().strokeBorder(theme.surface, lineWidth: 2.5))
                            .frame(width: 24, height: 24)
                            .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
                            .position(x: frame.minX + point.x * frame.width, y: frame.minY + point.y * frame.height)
                            .transition(reduceMotion ? .opacity : .scale(scale: 0.4).combined(with: .opacity))
                            .allowsHitTesting(false)
                            .accessibilityLabel("The spot you pointed at")
                    }
                    Button { viewing = index } label: {
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(theme.ink)
                            .frame(width: 44, height: 44)
                            .glassEffect(.regular.interactive(), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    .padding(6)
                    .accessibilityLabel("Open \(version.label) full size")
                } else {
                    // Its own shape, quiet; a failure says so and offers Retry.
                    PicturePlaceholder(aspect: pictureAspect(version.size), state: loader.loads[index]) { loader.retry(index) }
                        .frame(width: geo.size.width, height: geo.size.height)
                }
            }
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 34)
    }

    private func go(_ choice: VariationsChoice) {
        guard let message = draft.answer(choice) else { return }
        noteFocused = false
        send(message, answerWords(message, labels: view.versions.map(\.label)))
    }

    private func load() async {
        loader.fetch = { index in
            #if DEBUG
                if Fixture.requested != nil { return try await Fixture.variationFetch(index) }
            #endif
            let image = try await model.sync.variationImage(slot, requestId: requestId, index: index)
            guard let data = Data(base64Encoded: image.data), let picture = UIImage(data: data) else { throw PictureError.unreadable }
            return picture
        }
        await loader.loadAll()
    }
}

private enum PictureError: Error { case unreadable }
