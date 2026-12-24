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

    @Test func aPanelNeedsTheChatsMinimumBesideIt() {
        #expect(panelFitsBeside(room: 820))
        #expect(panelFitsBeside(room: 1180))
        #expect(!panelFitsBeside(room: 819))
        #expect(!panelFitsBeside(room: 0))
    }

    @Test func theSidebarOnlySlidesAwayWhereThePanelThenFits() {
        #expect(hidesSidebar(panelOpen: true, windowWidth: 820))
        #expect(hidesSidebar(panelOpen: true, windowWidth: 1024))
        #expect(!hidesSidebar(panelOpen: true, windowWidth: 819))
        #expect(!hidesSidebar(panelOpen: true, windowWidth: 700))
        #expect(!hidesSidebar(panelOpen: true, windowWidth: 1100))
        #expect(!hidesSidebar(panelOpen: false, windowWidth: 900))
    }

    @Test func aSidebarBroughtBackLeavesThePanelASheet() {
        // 900 points wide, the panel open, the sidebar hidden: the chat has the window.
        #expect(panelFitsBeside(room: panelRoom(measured: 900, window: 900, settling: false)))
        // The user taps the sidebar button: the chat's column is 540 and the window is still 900. That is a sheet, not a chat 140 wide.
        #expect(!panelFitsBeside(room: panelRoom(measured: 540, window: 900, settling: false)))
        // The sidebar goes again: beside once more.
        #expect(panelFitsBeside(room: panelRoom(measured: 900, window: 900, settling: false)))
    }

    @Test func aPanelOpeningUnderASidebarThatIsAboutToGoIsNotASheetFirst() {
        // Opening in a 900 point window with the sidebar still there: for the moment the sidebar slides away it is beside, not a sheet that
        // gives way a moment later.
        #expect(panelFitsBeside(room: panelRoom(measured: 540, window: 900, settling: true)))
        // A window with no room for a panel at all is a sheet from the start, and its sidebar stays.
        #expect(!panelFitsBeside(room: panelRoom(measured: 560, window: 700, settling: true)))
        // A window wide enough to keep its sidebar: its column is the room.
        #expect(!panelFitsBeside(room: panelRoom(measured: 700, window: 1180, settling: true)))
        #expect(panelFitsBeside(room: panelRoom(measured: 840, window: 1180, settling: true)))
    }

    @Test func aDockedCardIsNeverTallerThanWhatShows() {
        #expect(dockLimit(visibleHeight: 0) == nil)
        #expect(dockLimit(visibleHeight: 800) == 704)
        // A phone on its side with the keyboard up: 160 points show. The old floor of 220 put the card under the bar.
        #expect(dockLimit(visibleHeight: 160) == 80)
        for visible in stride(from: 1.0, through: 1000, by: 7) {
            let limit = dockLimit(visibleHeight: visible)!
            #expect(limit <= visible, "\(visible)")
            #expect(limit > 0, "\(visible)")
        }
        // Growing the area never shrinks the card.
        var last = 0.0
        for visible in stride(from: 1.0, through: 1000, by: 1) {
            let limit = dockLimit(visibleHeight: visible)!
            #expect(limit >= last)
            last = limit
        }
    }

    /// An edge that jitters in its last bits must read as the same, or each jitter lays the card out again, forever.
    @Test func aMeasuredEdgeReadsTheSameThroughAJitter() {
        // Edges as they fall on a 2x screen's pixels and on a 3x one's.
        for edge in [523.5, 667.0, 493.0 + 2.0 / 3, 240.0 + 1.0 / 3] {
            #expect(steadyPoints(edge + 1e-9) == steadyPoints(edge - 1e-9), "\(edge)")
            #expect(abs(steadyPoints(edge) - edge) <= 0.25, "\(edge)")
        }
    }

    @Test func theSuggestedRowsLeaveTheBarAndSomeChatAboveThem() {
        #expect(suggestionRowsLimit(cardBottom: 0) == nil)
        // A tall phone: what is above the card's bottom, less the bar, the card's own heading and a strip of chat.
        #expect(suggestionRowsLimit(cardBottom: 690) == 430)
        // The keyboard up on a small phone: a whole row still shows (about 105 points), and never all of the room.
        #expect(suggestionRowsLimit(cardBottom: 260) == 117)
        #expect(suggestionRowsLimit(cardBottom: 300) == 120)
        var last = 0.0
        for bottom in stride(from: 1.0, through: 1400, by: 1) {
            let limit = suggestionRowsLimit(cardBottom: bottom)!
            #expect(limit > 0 && limit < bottom, "\(bottom)")
            #expect(limit >= last, "\(bottom)")
            last = limit
        }
    }
}
