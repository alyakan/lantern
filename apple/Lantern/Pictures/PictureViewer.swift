import LanternStore
import LanternView
import SwiftUI
import UIKit

/// Claude's pictures full size: opens fitted (the whole picture), pinches and double-taps between fit and one to one, pages
/// between the versions with each one's name and note under it, and can Pick one from here (`pick`; nil for a lone picture).
struct PictureViewer: View {
    let items: [PictureItem]
    let loader: PictureLoader
    let start: Int
    /// "Pick this": the index of the one on show. Nil: nothing to pick (a thread's picture).
    var pick: ((Int) -> Void)?
    var picking = false
    /// The page the viewer is on, as the user pages (the card behind it follows).
    var onPage: ((Int) -> Void)?
    /// False for pictures with no names of their own: only the dots are under them.
    var captions = true
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var index: Int
    @State private var fitted = true

    init(items: [PictureItem], loader: PictureLoader, start: Int = 0, pick: ((Int) -> Void)? = nil, picking: Bool = false, onPage: ((Int) -> Void)? = nil, captions: Bool = true) {
        self.items = items
        self.loader = loader
        self.start = start
        self.pick = pick
        self.picking = picking
        self.onPage = onPage
        self.captions = captions
        _index = State(initialValue: min(max(0, start), max(0, items.count - 1)))
    }

    private var current: PictureItem { items[index] }

    var body: some View {
        Group {
            if lone { lonePicture } else { gallery }
        }
        .background(theme.ground.ignoresSafeArea())
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: index)
        .sensoryFeedback(.selection, trigger: index)
        .onChange(of: index) { onPage?(index) }
    }

    /// A single picture with nothing to say about it or pick (a thread's): the picture, and a way out.
    private var lone: Bool { items.count == 1 && pick == nil }

    private var lonePicture: some View {
        pager.safeAreaInset(edge: .top, spacing: 0) {
            HStack {
                closeButton
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
        }
    }

    private var pager: some View {
        Pager(items: items, loader: loader, index: $index, fitted: $fitted)
    }

    /// The pager with air above and below, for the chromes where it sits between bars.
    private var spacedPager: some View {
        pager.padding(.vertical, 10)
    }

    // MARK: The viewer

    private var gallery: some View {
        spacedPager
            .safeAreaInset(edge: .top, spacing: 0) {
                HStack {
                    closeButton
                    Spacer()
                    if items.count > 1 {
                        Text(pictureCount(index, of: items.count))
                            .font(.footnote.weight(.semibold).monospacedDigit())
                            .foregroundStyle(theme.ink)
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .glassEffect(.regular, in: Capsule())
                            .accessibilityLabel("Picture \(pictureCount(index, of: items.count))")
                    }
                    Spacer()
                    Color.clear.frame(width: 44, height: 44)
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if captions { captionCard } else { bareDots }
            }
    }

    private var captionCard: some View {
        VStack(spacing: 12) {
            caption(centered: false, lines: 3)
            if items.count > 1 { dots }
            pickButton
        }
        .padding(18)
        .frame(maxWidth: 560)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
        .frame(maxWidth: .infinity)
    }

    private var bareDots: some View {
        dots
            .padding(.horizontal, 14)
            .frame(height: 28)
            .glassEffect(.regular, in: Capsule())
            .padding(.bottom, 6)
    }

    // MARK: Parts

    private var closeButton: some View {
        Button { dismiss() } label: {
            Image(systemName: "xmark")
                .font(.body.weight(.semibold))
                .foregroundStyle(theme.ink)
                .frame(width: 44, height: 44)
                .glassEffect(.regular.interactive(), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close")
    }

    /// The version's name, and what is different about it.
    private func caption(centered: Bool, lines: Int) -> some View {
        VStack(alignment: centered ? .center : .leading, spacing: 3) {
            Text(current.label).font(.title3.weight(.semibold)).foregroundStyle(theme.ink).lineLimit(2)
            if !current.note.isEmpty {
                Text(current.note).font(.callout).foregroundStyle(theme.muted).lineLimit(lines)
            }
        }
        .multilineTextAlignment(centered ? .center : .leading)
        .frame(maxWidth: .infinity, alignment: centered ? .center : .leading)
        .accessibilityElement(children: .combine)
    }

    private var dots: some View {
        HStack(spacing: 7) {
            ForEach(items) { item in
                Circle().fill(item.id == index ? theme.accent : theme.faint.opacity(0.45)).frame(width: 7, height: 7)
            }
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var pickButton: some View {
        if let pick {
            Button { pick(index) } label: {
                Text("Pick this")
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(theme.onAccent)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(theme.accent, in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(picking)
            .opacity(picking ? 0.55 : 1)
            .accessibilityHint("Picks \(current.label) and goes back to the card")
        }
    }
}

/// The pictures side by side, one page each. A swipe pages while the picture on show is whole; once it is zoomed in a swipe moves the
/// picture instead (pinch out, or double-tap, to page again).
private struct Pager: View {
    let items: [PictureItem]
    let loader: PictureLoader
    @Binding var index: Int
    @Binding var fitted: Bool

    var body: some View {
        ScrollViewReader { pages in
            ScrollView(.horizontal) {
                LazyHStack(spacing: 0) {
                    ForEach(items) { item in
                        Stage(item: item, loader: loader, active: item.id == index, fitted: $fitted)
                            .containerRelativeFrame(.horizontal)
                            .id(item.id)
                    }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition(id: Binding(get: { Optional(index) }, set: { if let new = $0, new != index { index = new } }))
            .scrollIndicators(.hidden)
            .scrollDisabled(!fitted || items.count < 2)
            .onChange(of: index) { fitted = true }
            // A sheet lays the pages out before it knows its width, and the page asked for is lost (the first one showed under
            // the tapped one's name): it is asked for again once there is a width, and when the window turns or resizes.
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { _ in pages.scrollTo(index) }
        }
    }
}

/// One page: the picture, zoomable, or while it isn't there its placeholder.
private struct Stage: View {
    let item: PictureItem
    let loader: PictureLoader
    let active: Bool
    @Binding var fitted: Bool

    var body: some View {
        if let image = loader.images[item.id] {
            ZoomableImage(image: image, active: active, fitted: $fitted)
                .accessibilityElement()
                .accessibilityLabel(item.note.isEmpty ? item.label : "\(item.label): \(item.note)")
                .accessibilityAddTraits(.isImage)
                .accessibilityHint("Pinch or double tap to zoom")
        } else {
            PicturePlaceholder(aspect: pictureAspect(item.size), state: loader.loads[item.id]) { loader.retry(item.id) }
                .padding(20)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// When the connection to the Mac comes back, every picture that failed is asked for again.
struct RetriesWhenConnected: ViewModifier {
    let loader: PictureLoader
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.onChange(of: model.sync.features.isEmpty) { _, none in
            if !none { loader.retryFailed() }
        }
    }
}

extension View {
    func retriesWhenConnected(_ loader: PictureLoader) -> some View {
        modifier(RetriesWhenConnected(loader: loader))
    }
}
