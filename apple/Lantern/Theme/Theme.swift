import SwiftUI
import LanternDesign

/// The palette a view draws in: Saffron & Ink's light or dark, by the appearance the system (or Settings) gives the screen.
struct Theme: Equatable {
    let palette: Palette

    static func `for`(_ scheme: ColorScheme) -> Theme {
        Theme(palette: scheme == .dark ? .dark : .light)
    }

    var ground: Color { Color(palette.ground) }
    var surface: Color { Color(palette.surface) }
    var raised: Color { Color(palette.raised) }
    var line: Color { Color(palette.line) }
    var ink: Color { Color(palette.ink) }
    var ink2: Color { Color(palette.ink2) }
    var muted: Color { Color(palette.muted) }
    var faint: Color { Color(palette.faint) }
    var accent: Color { Color(palette.accent) }
    var accentSoft: Color { Color(palette.accentSoft) }
    var onAccent: Color { Color(palette.onAccent) }
    var accentInk: Color { Color(palette.accentInk) }
    var attn: Color { Color(palette.attn) }
    var working: Color { Color(palette.working) }
    var done: Color { Color(palette.done) }
    var notice: Color { Color(palette.notice) }
    var add: Color { Color(palette.add) }
    var del: Color { Color(palette.del) }
    var codeBackground: Color { Color(palette.codeBackground) }
    /// A card on a sheet's glass: white in light, iOS's raised grey in dark (the surface grey would sink into the glass).
    var sheetCard: Color { palette == .dark ? raised : ground }
    /// A page, and a card on it: a page over the app stands a step up from the ground in the dark, or its edge is lost in it.
    func page(overApp: Bool) -> Color { overApp && palette == .dark ? surface : ground }
    func card(overApp: Bool) -> Color { overApp && palette == .dark ? raised : surface }
    /// A sheet's content standing as a page of its own (Work's details beside its list), and the cards on it: there is no glass under
    /// it, so the page is the ground in the dark and grey in the light, as iOS draws a page of grouped cards.
    var pageOfCards: Color { palette == .dark ? ground : surface }
    func card(onPage: Bool) -> Color { onPage && palette == .dark ? surface : sheetCard }
}

extension Theme {
    /// The glass of what sits over the chat (the message box and its neighbours): mostly the surface's colour, so the words
    /// passing under a shape don't show through its own.
    var overChat: Glass { .regular.tint(surface.opacity(0.7)) }
}

private struct ThemeReader: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let theme = Theme.for(scheme)
        // An iPad's tall sheet in clear glass takes a green cast from what is behind it in the dark. There it is a page
        // of its own; a phone's half sheet stays glass. (Outside a sheet this does nothing.)
        if UIDevice.current.userInterfaceIdiom == .pad {
            soft(content).environment(\.theme, theme).presentationBackground(theme.page(overApp: true))
        } else {
            soft(content).environment(\.theme, theme)
        }
    }

    /// What scrolls under a bar fades out there, on every screen, with no line where the bar begins.
    private func soft(_ content: Content) -> some View {
        content.scrollEdgeEffectStyle(.soft, for: .all)
    }
}

extension EnvironmentValues {
    @Entry var theme = Theme.for(.light)
    /// This page is a card over the app (an iPad's), not the whole screen: in the dark it is lifted off the black behind it.
    @Entry var overApp = false
    /// A sheet's content stands as a page of its own (see `Theme.pageOfCards`).
    @Entry var onPage = false
    /// Tells the iPad's layout that a chat's panel opened or closed, so the sidebar can give way while it is open.
    @Entry var panelOpened: (Bool) -> Void = { _ in }
}

extension View {
    /// Gives everything under it the theme for the appearance it is drawn in. Put on the root of each scene (and of a
    /// sheet, which may be drawn in its own appearance).
    func themed() -> some View {
        modifier(ThemeReader())
    }
}

extension Font {
    /// Lantern's type scale, set in SF on Dynamic Type's styles so it follows the reader's text size.
    static func lantern(_ role: TextRole) -> Font {
        switch role {
        case .largeTitle: .largeTitle.bold()
        case .title: .title.bold()
        case .heading: .title2.bold()
        case .body: .body
        case .reply: .body
        case .callout: .callout
        case .footnote: .footnote
        case .caption: .caption
        case .mono: .system(.footnote, design: .monospaced)
        }
    }
}
