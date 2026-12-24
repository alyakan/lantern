import SwiftUI

/// Behind what sits over the message box: the chat's own background, faded in just above it, so words scrolling underneath don't
/// run through the checklist line or show around the box. Reduce Transparency ends it with a hard edge instead of the fade.
///
/// Not iOS's own blur under a bar: that needs `safeAreaBar`, and with one, a chat that grew past the screen in one go (a thread
/// whose story had just arrived) kept the height of one screen, stayed half blank and could not be scrolled.
struct BarBackdrop: View {
    /// The fade starts this far above the bar (the room under the newest message, so at the foot nothing is dimmed) and is done
    /// before the checklist line's words, the first thing in the bar.
    private static let above: CGFloat = 16
    private static let into: CGFloat = 12

    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceTransparency) private var solid

    var body: some View {
        VStack(spacing: 0) {
            if !solid {
                LinearGradient(colors: [theme.ground.opacity(0), theme.ground], startPoint: .top, endPoint: .bottom)
                    .frame(height: Self.above + Self.into)
            }
            theme.ground
        }
        .padding(.top, solid ? 0 : -Self.above)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
    }
}
