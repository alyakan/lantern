import LanternView
import Testing

@Suite("The panel beside an iPad's chat")
struct ChatPanelTests {
    @Test func theSidebarHidesOnlyWhenAPanelIsOpenInANarrowWindow() {
        // A window too narrow for sidebar, chat and panel: the sidebar slides away while the panel is open.
        #expect(hidesSidebar(panelOpen: true, windowWidth: 834) == true)
        #expect(hidesSidebar(panelOpen: true, windowWidth: 1099.5) == true)
        // Wide enough for all three: the sidebar stays.
        #expect(hidesSidebar(panelOpen: true, windowWidth: 1100) == false)
        #expect(hidesSidebar(panelOpen: true, windowWidth: 1210) == false)
        // No panel: the sidebar stays whatever the width.
        #expect(hidesSidebar(panelOpen: false, windowWidth: 834) == false)
    }
}