import Foundation
import LanternLink
import LanternStore
import Testing

@Suite("What a Continue that didn't go says")
struct ContinueProblemTests {
    @Test func saysItInPlainWordsAndNeverTheLinksOwnText() {
        let raw = "The operation couldn\u{2019}t be completed. (NSPOSIXErrorDomain error 54 - Connection reset by peer)"
        #expect(continueProblem(LinkError.linkLost(raw)) == "Your Mac isn't connected right now. Continue once it is.")
        #expect(continueProblem(LinkError.unreachable(raw)) == "Your Mac isn't connected right now. Continue once it is.")
        #expect(continueProblem(TransportError.closed(raw)) == "Your Mac isn't connected right now. Continue once it is.")
        #expect(continueProblem(LinkError.noReply) == "Your Mac didn't answer in time. Try again.")
        #expect(continueProblem(URLError(.networkConnectionLost)) == "Couldn't continue this chat. Try again.")
        #expect(continueProblem(DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "bad"))) == "Couldn't continue this chat. Try again.")
        // What the phone says itself, and the Mac's own answer, as they are.
        #expect(continueProblem(SyncError("This Mac can't continue a paused chat from here yet. Update Lantern on it.")) == "This Mac can't continue a paused chat from here yet. Update Lantern on it.")
        #expect(continueProblem(LinkError.mac("That chat isn't open any more.")) == "That chat isn't open any more.")
        #expect(continueProblem(LinkError.mac(" ")) == "Couldn't continue this chat. Try again.")
    }
}
