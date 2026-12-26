import LanternDesign
import LanternStore
import LanternView
import SwiftUI

/// A small lantern for a chat. While work goes on its flame rises and sinks, about as slowly as breathing, and its light spreads a
/// little; the rest of the time it stands still, burning low. With Reduce Motion it never moves: a steady halo says it works.
struct LanternMark: View {
    let mark: ChatMark
    /// Its height.
    var size: CGFloat = 26
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceSetting
    /// The flame: 0 low, 1 high.
    @State private var flame: CGFloat = 0
    /// The flame leaning, -1 to 1, at its own pace so no two breaths look the same.
    @State private var lean: CGFloat = 0

    /// Half a breath, in seconds.
    private static let breath = 1.8

    var body: some View {
        let s = size
        ZStack(alignment: .top) {
            Circle()
                .fill(theme.accent)
                .frame(width: s * 0.9, height: s * 0.9)
                .blur(radius: s * 0.2)
                .opacity(mark.working ? 0.22 + 0.38 * flame : 0)
                .offset(y: s * 0.16)
            Handle()
                .stroke(theme.ink, style: StrokeStyle(lineWidth: s * 0.065, lineCap: .round))
                .frame(width: s * 0.34, height: s * 0.17)
                .offset(y: s * 0.05)
            Capsule().fill(theme.ink)
                .frame(width: s * 0.5, height: s * 0.1)
                .offset(y: s * 0.23)
            Glass()
                .fill(LinearGradient(colors: [Self.glow, Color(Palette.light.accent)], startPoint: .top, endPoint: .bottom))
                .frame(width: s * 0.62, height: s * 0.5)
                .offset(y: s * 0.36)
            Flame()
                .fill(.white)
                .frame(width: s * 0.21, height: s * 0.36)
                .scaleEffect(x: 1 - 0.1 * flame, y: 0.72 + 0.28 * flame, anchor: .bottom)
                .rotationEffect(.degrees(5 * lean), anchor: .bottom)
                .offset(y: s * 0.43)
            Capsule().fill(theme.ink)
                .frame(width: s * 0.58, height: s * 0.1)
                .offset(y: s * 0.89)
        }
        .frame(width: s * 0.7, height: s, alignment: .top)
        .overlay(alignment: .topTrailing) {
            if mark.needsYou {
                Circle()
                    .fill(theme.attn)
                    .overlay(Circle().stroke(theme.ground, lineWidth: max(1.5, s * 0.06)))
                    .frame(width: s * 0.32, height: s * 0.32)
                    .offset(x: s * 0.06, y: s * 0.02)
                    .transition(.grows(from: 0))
            }
        }
        .onAppear { burn(mark.working) }
        .onChange(of: mark.working) { _, on in burn(on) }
        .accessibilityHidden(true)
    }

    private static let glow = Color(red: 1, green: 0.84, blue: 0.45)

    private func burn(_ on: Bool) {
        guard !Motion.reduced(reduceSetting) else { return }
        if on {
            withAnimation(.easeInOut(duration: Self.breath * Motion.slow).repeatForever(autoreverses: true)) { flame = 1 }
            lean = -1
            withAnimation(.easeInOut(duration: Self.breath * 1.37 * Motion.slow).repeatForever(autoreverses: true)) { lean = 1 }
        } else {
            withAnimation(.calm(.smooth(duration: 0.7 * Motion.slow))) { (flame, lean) = (0, 0) }
        }
    }
}

private nonisolated struct Handle: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.maxY))
        p.addCurve(to: CGPoint(x: r.maxX, y: r.maxY),
                   control1: CGPoint(x: r.minX, y: r.minY - r.height * 0.3), control2: CGPoint(x: r.maxX, y: r.minY - r.height * 0.3))
        return p
    }
}

/// The lit glass: narrow at its top and foot, round between.
private nonisolated struct Glass: Shape {
    func path(in r: CGRect) -> Path {
        let c = r.width * 0.16
        var p = Path()
        p.move(to: CGPoint(x: r.minX + c, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX - c, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX - c, y: r.maxY), control: CGPoint(x: r.maxX + c * 0.9, y: r.midY))
        p.addLine(to: CGPoint(x: r.minX + c, y: r.maxY))
        p.addQuadCurve(to: CGPoint(x: r.minX + c, y: r.minY), control: CGPoint(x: r.minX - c * 0.9, y: r.midY))
        return p
    }
}

private nonisolated struct Flame: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.midX, y: r.minY))
        p.addCurve(to: CGPoint(x: r.midX, y: r.maxY),
                   control1: CGPoint(x: r.maxX, y: r.minY + r.height * 0.4), control2: CGPoint(x: r.maxX + r.width * 0.05, y: r.maxY))
        p.addCurve(to: CGPoint(x: r.midX, y: r.minY),
                   control1: CGPoint(x: r.minX - r.width * 0.05, y: r.maxY), control2: CGPoint(x: r.minX, y: r.minY + r.height * 0.4))
        return p
    }
}

/// What a chat is doing, in words that change calmly (`PillPace`): the bar and the page say the same at the same time.
@MainActor
@Observable
final class LiveWords {
    private(set) var shown: String?
    @ObservationIgnored private var pace = PillPace()

    /// Follows `words` until cancelled: run it from a task that starts over when they change.
    func follow(_ words: String?) async {
        pace.want(words, now: now)
        while let wait = pace.next(now: now) {
            try? await Task.sleep(for: .milliseconds(wait))
            if Task.isCancelled { return }
            let next = pace.shown(now: now)
            if next != shown { withAnimation(.easeInOut(duration: 0.25)) { shown = next } }
        }
    }

    private var now: Int { Int(Date().timeIntervalSince1970 * 1000) }
}

/// The middle of a chat's bar, a button: the mark, the chat's name, and under it what goes on now (its project while it rests).
/// It opens the chat's highlights, which grow out of it.
struct ChatTitleButton: View {
    let title: String
    let mark: ChatMark
    let live: String?
    /// What the second line says while nothing goes on; empty, there is no second line.
    let resting: String
    let open: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: open) {
            HStack(spacing: 7) {
                LanternMark(mark: mark, size: 27)
                VStack(alignment: .leading, spacing: 0) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.ink)
                        .minimumScaleFactor(0.85)
                    Group {
                        if mark.needsYou {
                            Text("Needs you").fontWeight(.semibold).foregroundStyle(theme.accentInk)
                        } else if let words = live ?? (resting.isEmpty ? nil : resting) {
                            Text(words).foregroundStyle(theme.muted)
                        }
                    }
                    .font(.caption)
                    .transition(.opacity)
                    .contentTransition(.opacity)
                }
                .lineLimit(1)
            }
            .padding(.leading, 9)
            .padding(.trailing, 13)
            .frame(height: 44)
            .contentShape(Capsule())
            .glassEffect(.regular.interactive(), in: Capsule())
            // The name moves up as a second line comes under it.
            .animation(.calm(.smooth(duration: 0.3)), value: resting.isEmpty && live == nil && !mark.needsYou)
        }
        .buttonStyle(.plain)
        // The bar has one line's height whatever the text size: bigger words would leave it.
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(mark.spoken(title: title))
        .accessibilityValue(live ?? "")
        .accessibilityHint("Opens this chat's highlights")
        .accessibilityShowsLargeContentViewer { Text(title) }
    }
}

extension AppModel {
    var isConnected: Bool { if case .connected = state { true } else { false } }
    /// What a screen says (see `shown`): a link just dropped still looks connected for a moment. Acting goes by `isConnected`.
    var looksConnected: Bool { if case .connected = shown { true } else { false } }
}
