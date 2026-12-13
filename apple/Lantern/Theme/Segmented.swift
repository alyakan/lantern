import SwiftUI

/// A segmented control in the shape of FuelFox's (FFSegmented): a glassy capsule track holding a lens that marks the chosen
/// segment and slides to the one you tap. The lens is white in light, a raised glass in dark; the chosen label is semibold in
/// ink, the others muted. Two to four short options. The slide glides (no overshoot: Lantern's motion stays calm).
struct Segmented<Value: Hashable>: View {
    let title: String
    let options: [(value: Value, label: String)]
    @Binding var selection: Value

    @Namespace private var lens
    @Environment(\.theme) private var theme
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.value) { opt in
                let on = selection == opt.value
                Button {
                    withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { selection = opt.value }
                } label: {
                    Text(opt.label)
                        .font(.subheadline.weight(on ? .semibold : .medium))
                        .foregroundStyle(on ? theme.ink : theme.muted)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .padding(.horizontal, 10)
                        .background {
                            if on { lensView.matchedGeometryEffect(id: "lens", in: lens) }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            }
        }
        .padding(3)
        .background { track }
        .overlay(Capsule().stroke(scheme == .dark ? Color.white.opacity(0.12) : theme.line, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
    }

    /// The track: a faint wash with a lit edge, top left to bottom right, and a hairline shadow under it.
    private var track: some View {
        ZStack {
            Capsule().fill(scheme == .dark ? Color.white.opacity(0.06) : theme.surface)
            Capsule()
                .stroke(LinearGradient(colors: [.white.opacity(scheme == .dark ? 0.16 : 0.95), .white.opacity(scheme == .dark ? 0.05 : 0.4)],
                                       startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 2)
                .clipShape(Capsule())
        }
        .compositingGroup()
        .shadow(color: .black.opacity(scheme == .dark ? 0.25 : 0.08), radius: 1.5, x: 0, y: 1)
    }

    /// The lens: white in light; in dark, the raised grey over a thin material, with the glass hairline and a soft shadow.
    private var lensView: some View {
        Capsule()
            .fill(scheme == .dark ? AnyShapeStyle(theme.raised.opacity(0.55)) : AnyShapeStyle(Color.white))
            .background(scheme == .dark ? AnyShapeStyle(.ultraThinMaterial) : AnyShapeStyle(Color.clear), in: Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(scheme == .dark ? 0.14 : 0.75), lineWidth: 0.5))
            .shadow(color: .black.opacity(scheme == .dark ? 0.35 : 0.10), radius: 4, x: 0, y: 2)
    }
}
