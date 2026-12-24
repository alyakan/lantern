import LanternProtocol
import LanternStore
import LanternView
import SwiftUI
import UIKit

/// What the phone asks the Mac for: a thread's story and its pictures. (A fixture has no Mac, so it answers itself.)
@MainActor
func loadStory(_ model: AppModel, _ slot: String) async throws -> RemoteThreadStory {
    #if DEBUG
        if Fixture.requested != nil { return Fixture.story(slot) }
    #endif
    return try await model.sync.threadStory(slot)
}

@MainActor
func loadPicture(_ model: AppModel, _ slot: String, _ id: String) async -> UIImage? {
    #if DEBUG
        if Fixture.requested != nil { return id == "0x" ? nil : Fixture.sampleImage(id) }
    #endif
    guard let image = try? await model.sync.threadPicture(slot, id: id), let data = Data(base64Encoded: image.data) else { return nil }
    return UIImage(data: data)
}

/// Above a thread's conversation: what it is for and how it is going, so the raw work below needn't be read to know. A breadcrumb
/// back to its coordinator, its goal, when it started and on what, its checklist (the step it is on beats gently), chips of its
/// test counts and what it changed, and thumbnails of the newest pictures it made (a tap shows one in full).
struct ThreadStoryHeader: View {
    let slot: String
    /// Changes when the thread does something, so the story is asked for again.
    let refresh: String
    let parentTitle: String?
    let back: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var story: RemoteThreadStory?
    @State private var pictures: [String: UIImage] = [:]
    /// Pictures the Mac no longer has (or that couldn't be read): never drawn, so no empty box is left in the row.
    @State private var missing: Set<String> = []
    @State private var shown: PictureRequest?
    @State private var mergeSheet = false
    @State private var beat = false

    /// `story`: what is shown until the Mac’s answer (the tests give one; the app has none to give).
    init(slot: String, refresh: String, parentTitle: String?, back: @escaping () -> Void, story: RemoteThreadStory? = nil) {
        self.slot = slot
        self.refresh = refresh
        self.parentTitle = parentTitle
        self.back = back
        _story = State(initialValue: story)
    }

    /// A tapped picture, with the rest of its row to swipe through.
    struct PictureRequest: Identifiable {
        let slot: String
        let pictures: PictureSet
        /// Each picture's file name, in the same order.
        let names: [String]
        /// The pictures the row already holds, so they are there at once.
        let have: [String: UIImage]
        var id: String { pictures.ids[pictures.start] }

        init?(slot: String, story: RemoteThreadStory?, row: [String], tapped: String, have: [String: UIImage]) {
            guard let story, let set = PictureSet(row: row, tapped: tapped) else { return nil }
            let named = Dictionary(story.images.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
            self.slot = slot
            pictures = set
            names = set.ids.map { named[$0] ?? "" }
            self.have = have
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            // Always there, so the story is asked for even before there is one to draw.
            Color.clear.frame(height: 0)
                .task(id: refresh) {
                    if let fresh = try? await loadStory(model, slot) { story = fresh }
                }
            if let story {
                content(story, header: storyHeaderOf(story, now: Int(Date().timeIntervalSince1970 * 1000)), sheet: mergeSheetOf(story))
            }
        }
        .sheet(item: $shown) { request in
            PictureSheet(request: request).themed()
        }
        .sheet(isPresented: $mergeSheet) {
            ReadyToMergeSheet(slot: slot).themed()
                .environment(model)
                .halfOrFullSheet()
                .presentationDragIndicator(.visible)
        }
        #if DEBUG
            .onAppear { if Fixture.at?.hasPrefix("thread-merge") == true { mergeSheet = true } }
        #endif
    }

    private func content(_ story: RemoteThreadStory, header: StoryHeader, sheet: MergeSheet?) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            breadcrumb(story)
            if !header.goal.isEmpty {
                Text(header.goal)
                    .font(.lantern(.body).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            meta(header)
            if !header.steps.isEmpty { steps(header) }
            chips(header)
            thumbnails(header.pictures.filter { !missing.contains($0) })
            if let sheet, sheet.state == .open {
                Button { mergeSheet = true } label: {
                    Text("Ready to merge")
                        .font(.lantern(.footnote).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 16)
                        .frame(height: 34)
                        .background(theme.accent, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows what changed and asks whether to merge it")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.raised, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    /// "Coordinator › Thread": a drawn chevron, sized to the words beside it.
    private func breadcrumb(_ story: RemoteThreadStory) -> some View {
        HStack(spacing: 5) {
            if let parentTitle {
                Button(action: back) {
                    Text(parentTitle).lineLimit(1)
                }
                .buttonStyle(.plain)
                .foregroundStyle(theme.accentInk)
                .accessibilityHint("Back to the coordinator")
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(theme.faint)
                    .accessibilityHidden(true)
            }
            Text(story.name).lineLimit(1).foregroundStyle(theme.ink2)
        }
        .font(.system(size: 12.5, weight: .medium))
    }

    private func meta(_ header: StoryHeader) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text([header.started, header.model].compactMap(\.self).joined(separator: " · "))
                .font(.system(size: 12.5))
                .foregroundStyle(theme.ink2)
            if let branch = header.branch {
                Text(branch)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
    }

    private func steps(_ header: StoryHeader) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let line = header.stepsLine {
                Text(line).font(.system(size: 12, weight: .semibold)).foregroundStyle(theme.ink2)
            }
            ForEach(header.steps) { step in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    stepMark(step.state)
                    Text(step.text)
                        .font(.system(size: 13, weight: step.state == .current ? .semibold : .regular))
                        .foregroundStyle(step.state == .pending ? theme.muted : theme.ink)
                        .strikethrough(step.state == .done, color: theme.faint)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(step.text), \(step.state == .done ? "done" : step.state == .current ? "in progress" : "to do")")
            }
        }
    }

    @ViewBuilder
    private func stepMark(_ state: StoryStep.State) -> some View {
        switch state {
        case .done:
            Image(systemName: "checkmark.circle.fill").font(.system(size: 12)).foregroundStyle(theme.done)
        case .current:
            Circle().fill(theme.working).frame(width: 9, height: 9)
                .opacity(!reduceMotion && beat ? 0.35 : 1)
                .animation(reduceMotion ? nil : .easeInOut(duration: 1.0).repeatForever(autoreverses: true), value: beat)
                .frame(width: 12)
                .onAppear { beat = true }
        case .pending:
            Image(systemName: "circle").font(.system(size: 12)).foregroundStyle(theme.faint)
        }
    }

    @ViewBuilder
    private func chips(_ header: StoryHeader) -> some View {
        let all = header.tests.map { ($0.text, $0.failed) } + (header.changes.map { [($0, false)] } ?? [])
        if !all.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(Array(all.enumerated()), id: \.offset) { _, chip in
                    Text(chip.0)
                        .font(.system(size: 11.5, weight: .medium).monospacedDigit())
                        .foregroundStyle(chip.1 ? theme.del : theme.ink2)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(theme.surface, in: Capsule())
                }
            }
        }
    }

    /// The pictures that exist: a quiet placeholder with a spinner while one is fetched, the picture fading in when it is here, and
    /// one that can't be had taken out of the row (a row with none is not drawn at all).
    @ViewBuilder
    private func thumbnails(_ ids: [String]) -> some View {
        if !ids.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(ids, id: \.self) { id in
                        Button { shown = PictureRequest(slot: slot, story: story, row: ids, tapped: id, have: pictures) } label: {
                            ZStack {
                                RoundedRectangle(cornerRadius: 10, style: .continuous).fill(theme.surface)
                                if let image = pictures[id] {
                                    Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
                                } else {
                                    ProgressView().controlSize(.small).tint(theme.muted)
                                }
                            }
                            .frame(width: 72, height: 72)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(theme.line, lineWidth: 0.5))
                            .animation(reduceMotion ? nil : .easeOut(duration: 0.25), value: pictures[id] != nil)
                        }
                        .buttonStyle(.plain)
                        .disabled(pictures[id] == nil)
                        .accessibilityLabel(pictures[id] == nil ? "A picture the thread made, loading" : "A picture the thread made")
                        .accessibilityHint("Shows it in full")
                        .task(id: id) {
                            guard pictures[id] == nil else { return }
                            let image = await loadPicture(model, slot, id)
                            if Task.isCancelled { return }
                            if let image { pictures[id] = image } else { missing.insert(id) }
                        }
                    }
                }
            }
        }
    }
}

/// A thread's pictures, full size: opens on the one tapped and swipes between those of its row, each under its name. Each opens
/// whole, pinches and double-taps, and one that didn't load says so with Retry.
struct PictureSheet: View {
    let request: ThreadStoryHeader.PictureRequest
    @Environment(AppModel.self) private var model
    @State private var loader: PictureLoader

    init(request: ThreadStoryHeader.PictureRequest) {
        self.request = request
        _loader = State(initialValue: PictureLoader(count: request.pictures.ids.count))
    }

    var body: some View {
        PictureViewer(items: request.names.enumerated().map { PictureItem(id: $0.offset, label: $0.element) }, loader: loader, start: request.pictures.start)
            .retriesWhenConnected(loader)
            .task {
                loader.fetch = { index in
                    let id = request.pictures.ids[index]
                    if let held = request.have[id] { return held }
                    guard let picture = await loadPicture(model, request.slot, id) else { throw PictureLoadError.failed }
                    return picture
                }
                await loader.loadAll()
            }
    }
}

private enum PictureLoadError: Error { case failed }

/// Chips and thumbnails that run onto the next line when the width runs out.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    /// One wider than the whole line is given the line, to wrap or cut its words within it.
    private func fitted(_ view: LayoutSubview, _ width: CGFloat) -> CGSize {
        let size = view.sizeThatFits(.unspecified)
        return size.width > width ? view.sizeThatFits(ProposedViewSize(width: width, height: nil)) : size
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = fitted(view, width)
            if x > 0, x + size.width > width { y += row + spacing; x = 0; row = 0 }
            x += size.width + spacing
            row = max(row, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for view in subviews {
            let size = fitted(view, bounds.width)
            if x > bounds.minX, x + size.width > bounds.maxX { y += row + spacing; x = bounds.minX; row = 0 }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
