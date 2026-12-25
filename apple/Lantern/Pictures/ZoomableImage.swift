import LanternView
import SwiftUI
import UIKit

/// One picture in a viewer: opens whole (fitted to the page), pinches in and out, drags when zoomed and double-taps between fit and
/// one to one. `fitted` tells the pager around it whether a horizontal swipe is the pager's or the picture's.
struct ZoomableImage: UIViewRepresentable {
    let image: UIImage
    /// Only the page on show says whether it is fitted: a neighbour laying itself out must not overwrite a zoomed page's answer.
    let active: Bool
    @Binding var fitted: Bool

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> ZoomScroll {
        let view = ZoomScroll()
        view.onFitted = { value in
            let coordinator = context.coordinator
            guard coordinator.active, coordinator.fitted?.wrappedValue != value else { return }
            DispatchQueue.main.async { coordinator.fitted?.wrappedValue = value }
        }
        return view
    }

    func updateUIView(_ view: ZoomScroll, context: Context) {
        context.coordinator.fitted = $fitted
        context.coordinator.active = active
        view.show(image)
    }

    final class Coordinator {
        var active = false
        var fitted: Binding<Bool>?
    }
}

/// The scroll view behind ZoomableImage. Zoom levels come from LanternView's `zoomStops`, so the rules are tested apart from this.
final class ZoomScroll: UIScrollView, UIScrollViewDelegate {
    private let imageView = UIImageView()
    private var pixels = CGSize.zero
    private var stops: ZoomStops?
    private var laidOutFor = CGSize.zero
    var onFitted: ((Bool) -> Void)?
    #if DEBUG
    private var debugZoomed = false
    #endif

    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        bouncesZoom = true
        decelerationRate = .fast
        backgroundColor = .clear
        imageView.isUserInteractionEnabled = true
        addSubview(imageView)
        let double = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
        double.numberOfTapsRequired = 2
        addGestureRecognizer(double)
        isAccessibilityElement = false
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) { fatalError() }

    func show(_ image: UIImage) {
        guard imageView.image !== image else { return }
        imageView.image = image
        pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        imageView.frame = CGRect(origin: .zero, size: pixels)
        contentSize = pixels
        laidOutFor = .zero
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0 else { return }
        if bounds.size != laidOutFor {
            // A new picture, or the page changed size (rotation, the chrome moving): fitted stays fitted, zoomed stays where it is.
            let wasFitted = stops.map { isFitted(Double(zoomScale), $0) } ?? true
            guard let next = zoomStops(container: bounds.size, image: pixels, pixelsPerPoint: Double(traitCollection.displayScale)) else { return }
            stops = next
            minimumZoomScale = CGFloat(next.fit)
            maximumZoomScale = CGFloat(next.most)
            laidOutFor = bounds.size
            if wasFitted || zoomScale < minimumZoomScale { zoomScale = minimumZoomScale }
            #if DEBUG
            // Screenshots only: `-at v1-viewer-zoomed` opens at one to one (the simulator can't pinch or double-tap fast enough).
            if !debugZoomed, (Fixture.at ?? "").hasSuffix("zoomed") { debugZoomed = true; zoomScale = CGFloat(next.full) }
            #endif
            report()
        }
        centre()
    }

    func viewForZooming(in _: UIScrollView) -> UIView? { imageView }

    func scrollViewDidZoom(_: UIScrollView) {
        centre()
        report()
    }

    /// A picture smaller than the page sits in its middle, not its top left corner.
    private func centre() {
        let side = { (page: CGFloat, content: CGFloat) in max(0, (page - content) / 2) }
        let inset = UIEdgeInsets(top: side(bounds.height, contentSize.height), left: side(bounds.width, contentSize.width),
                                 bottom: side(bounds.height, contentSize.height), right: side(bounds.width, contentSize.width))
        if contentInset != inset { contentInset = inset }
        if let stops, isFitted(Double(zoomScale), stops) { contentOffset = CGPoint(x: -inset.left, y: -inset.top) }
    }

    private func report() {
        guard let stops else { return }
        onFitted?(isFitted(Double(zoomScale), stops))
    }

    @objc private func doubleTapped(_ tap: UITapGestureRecognizer) {
        guard let stops else { return }
        let target = CGFloat(doubleTapZoom(from: Double(zoomScale), stops))
        let animated = !UIAccessibility.isReduceMotionEnabled
        if target <= minimumZoomScale + 0.0001 {
            setZoomScale(target, animated: animated)
        } else {
            let spot = tap.location(in: imageView)
            let size = CGSize(width: bounds.width / target, height: bounds.height / target)
            zoom(to: CGRect(x: spot.x - size.width / 2, y: spot.y - size.height / 2, width: size.width, height: size.height), animated: animated)
        }
    }
}

// MARK: Waiting and failing

/// What a picture is while it has not come: its own shape, in the card's quiet surface, with a slow sheen across it. No spinner, no
/// box. With Reduce Motion on the sheen is still. A failed one says so in a line and has Retry.
struct PicturePlaceholder: View {
    let aspect: Double
    let state: PictureState
    var corner: CGFloat = 18
    let retry: () -> Void
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: corner, style: .continuous).fill(theme.palette == .dark ? theme.raised : theme.surface)
            if case .failed = state {
                // The sheen stops where a failure stands: nothing is on its way.
            } else if !reduceMotion {
                Sheen().clipShape(RoundedRectangle(cornerRadius: corner, style: .continuous))
            }
            RoundedRectangle(cornerRadius: corner, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5)
            if case let .failed(words) = state {
                VStack(spacing: 10) {
                    Image(systemName: "photo.badge.exclamationmark").font(.title2).foregroundStyle(theme.muted)
                    Text(words)
                        .font(.lantern(.callout))
                        .foregroundStyle(theme.ink2)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                    Button(action: retry) {
                        Label("Retry", systemImage: "arrow.clockwise")
                            .font(.lantern(.callout).weight(.semibold))
                            .foregroundStyle(theme.accentInk)
                            .padding(.horizontal, 18)
                            .frame(minHeight: 44)
                            .background(theme.accentSoft, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Asks your Mac for this picture again")
                }
                .padding(20)
            }
        }
        .aspectRatio(aspect, contentMode: .fit)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(state == .loading ? "Loading the picture" : "")
    }
}

/// A soft band of light that crosses a placeholder every couple of seconds.
private struct Sheen: View {
    @Environment(\.theme) private var theme
    @State private var across = false

    var body: some View {
        GeometryReader { geo in
            LinearGradient(colors: [.clear, theme.palette == .dark ? Color.white.opacity(0.07) : theme.raised.opacity(0.9), .clear], startPoint: .leading, endPoint: .trailing)
                .frame(width: geo.size.width * 0.7)
                .offset(x: across ? geo.size.width : -geo.size.width * 0.7)
                .onAppear {
                    guard !Motion.isReduced else { return }
                    withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: false)) { across = true }
                }
        }
        .allowsHitTesting(false)
    }
}
