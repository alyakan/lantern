/// What opens beside an iPad's chat: its Changes, or a Cards deck. One at a time.
public enum ChatPanel: Equatable, Sendable {
    case changes(focus: String?)
    case deck(id: String)
}

/// Whether the sidebar slides away while the panel is open: a window too narrow for sidebar, chat and panel side by side
/// (an iPad in portrait, or Lantern beside another app) gives the panel the space.
public func hidesSidebar(panelOpen: Bool, windowWidth: Double) -> Bool {
    panelOpen && windowWidth < 1100
}