/// What opens beside an iPad's chat: its Changes, or a Cards deck. One at a time.
public enum ChatPanel: Equatable, Sendable {
    case changes(focus: String?)
    case deck(id: String)
}

/// How wide the panel is with its divider, and the least the chat keeps beside it.
public enum PanelSize {
    public static let width: Double = 400
    public static let chatMinimum: Double = 420
    /// The least room that holds both. A window under it has no room for a panel beside a chat at all.
    public static var needed: Double { width + chatMinimum }
}

/// Whether the sidebar slides away while the panel is open: only a window that has room for the chat and the panel side by side once
/// it has (an iPad in portrait is that, at 820 points or more), and too narrow to keep its sidebar as well (under 1100). Narrower than
/// that the panel is a sheet and the sidebar has no reason to move.
public func hidesSidebar(panelOpen: Bool, windowWidth: Double) -> Bool {
    panelOpen && windowWidth >= PanelSize.needed && windowWidth < 1100
}

/// Whether the panel stands beside the chat in `room` points (the chat's own column, measured with no panel in it): only when the
/// chat keeps `chatMinimum` of it. Else the panel opens as a sheet.
public func panelFitsBeside(room: Double) -> Bool {
    room >= PanelSize.needed
}

/// The room to decide by. Once the panel has been open a moment it is what the chat's column measures, whatever has been done to the
/// sidebar since (the user may bring it back). In that moment, while a sidebar that is about to slide away still takes its room, it is
/// what the window will give the chat once it has gone.
public func panelRoom(measured: Double, window: Double, settling: Bool) -> Double {
    settling && hidesSidebar(panelOpen: true, windowWidth: window) ? max(measured, window) : measured
}

/// The tallest a docked card may be in a chat area `visible` points high (under the bar, over the keyboard): the area less a strip of
/// it, and never taller than the area itself, however small it gets (a phone on its side with the keyboard up leaves little): past
/// that the card scrolls inside itself. No floor above the area: a card taller than what shows would sit under the bar.
public func dockLimit(visibleHeight visible: Double) -> Double? {
    guard visible > 0 else { return nil }
    return max(visible - 96, visible / 2)
}

/// The tallest the suggested rows may be, from how far down the window their card ends (what is under it, the box and the
/// keyboard, has had its room): that, less the bar, the card's heading and a strip of chat. In a small room they still get some
/// of it; past the limit they scroll.
public func suggestionRowsLimit(cardBottom bottom: Double) -> Double? {
    guard bottom > 0 else { return nil }
    return max(bottom - 260, min(120, bottom * 0.45))
}

/// A measured length snapped to half points, fit to set state from: a view's edge can jitter in its last bits, and each
/// jitter would otherwise lay it out again, forever. Half points are where a 2x screen's pixels are, and no 3x pixel is near the
/// line between two of them.
public func steadyPoints(_ points: Double) -> Double {
    (points * 2).rounded() / 2
}
