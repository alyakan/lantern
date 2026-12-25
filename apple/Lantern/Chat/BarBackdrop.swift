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

    /// What the page is drawn on, when that isn't the chat's background.
    var ground: Color?

    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceTransparency) private var solid

    var body: some View {
        let ground = ground ?? theme.ground
        VStack(spacing: 0) {
            if !solid {
                LinearGradient(colors: [ground.opacity(0), ground], startPoint: .top, endPoint: .bottom)
                    .frame(height: Self.above + Self.into)
            }
            ground
        }
        .padding(.top, solid ? 0 : -Self.above)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
    }
}

/// The same under the chat's top bar: words scrolling up fade out just below the title and the buttons, so none show between
/// them, and no line marks where the bar begins.
struct TopBarBackdrop: View {
    /// The fade is done this far above the bar's foot (under the buttons' lower edge) and starts this far below it (the room over
    /// the first message, so at the top nothing is dimmed).
    private static let into: CGFloat = 12
    private static let below: CGFloat = 8

    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceTransparency) private var solid

    var body: some View {
        // No height of its own: it hangs from the bar's foot, and its colour runs up under the bar.
        Color.clear
            .frame(height: 0)
            .background(alignment: .bottom) {
                theme.ground.frame(height: 200).offset(y: solid ? 0 : -Self.into)
            }
            .overlay(alignment: .top) {
                if !solid {
                    LinearGradient(colors: [theme.ground, theme.ground.opacity(0)], startPoint: .top, endPoint: .bottom)
                        .frame(height: Self.into + Self.below)
                        .offset(y: -Self.into)
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
