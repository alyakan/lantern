import Foundation
import LanternLive
import Testing

@Suite struct ShipPropsTests {
    /// What the Mac's pusher writes for a run that is going (src-tauri/src/remote/ship_live.rs `shown`): the keys are the contract.
    @Test func readsWhatTheMacPushesForARunThatIsGoing() throws {
        let json = #"{"phase":"running","title":"Shipping Mac 0.1.191 + TestFlight 143","step":"Build 143 uploaded","done":1,"total":3,"since":1999999000,"publish":false}"#
        let p = try JSONDecoder().decode(ShipProps.self, from: Data(json.utf8))
        #expect(p == ShipProps(phase: "running", title: "Shipping Mac 0.1.191 + TestFlight 143", step: "Build 143 uploaded", done: 1, total: 3, since: 1_999_999_000, publish: false))
    }

    @Test func aPhaseItDoesntKnowReadsAsRunningNotAsAPublish() throws {
        let p = try JSONDecoder().decode(ShipProps.self, from: Data(#"{"phase":"warp","title":"x","step":"","done":0,"total":0,"since":1,"publish":true}"#.utf8))
        let look = shipLook(p, stale: false)
        #expect(look.hue == .working)
        #expect(look.canPublish == false, "only a card the Mac said is ready shows Publish, whatever it says of publish")
    }
}

@Suite struct ShipLookTests {
    func props(_ phase: String, publish: Bool = false, done: Int = 1, total: Int = 3) -> ShipProps {
        ShipProps(phase: phase, title: "Shipping Mac 0.1.191", step: "Build 143 uploaded", done: done, total: total, since: 1, publish: publish)
    }

    @Test func eachPhaseHasItsWordItsSymbolAndItsHue() {
        let looks = ["running", "ready", "published", "done", "failed", "stopped", "ended"].map { shipLook(props($0, publish: $0 == "ready"), stale: false) }
        #expect(looks.map(\.words) == ["Shipping", "Ready to publish", "Published", "Done", "Failed", "Stopped", "Closed"])
        #expect(looks.map(\.hue) == [.working, .needsYou, .done, .done, .failed, .stale, .stale])
        #expect(Set(looks.map(\.symbol)).count >= 5)
    }

    @Test func onlyAReadyCardWithAPublishOffersPublish() {
        #expect(shipLook(props("ready", publish: true), stale: false).canPublish)
        #expect(!shipLook(props("ready", publish: false), stale: false).canPublish)
        for phase in ["running", "published", "done", "failed", "stopped", "ended"] {
            #expect(!shipLook(props(phase, publish: true), stale: false).canPublish, "\(phase)")
        }
        // A card that is stale is not known to still be ready: the app is asked, not the lock screen.
        #expect(!shipLook(props("ready", publish: true), stale: true).canPublish)
    }

    @Test func aStaleRunningCardSaysItIsNotUpdating() {
        let l = shipLook(props("running"), stale: true)
        #expect(l.words == "Not updating" && l.hue == .stale && !l.timer)
        #expect(shipLook(props("published"), stale: true).words == "Published")
    }

    @Test func countsTheStepsAndNeverMoreThanThereAre() {
        #expect(shipLook(props("running", done: 1, total: 3), stale: false).steps == StepsLook(done: 1, total: 3, words: "Step 2 of 3"))
        #expect(shipLook(props("running", done: 3, total: 3), stale: false).steps == StepsLook(done: 3, total: 3, words: "All 3 steps done"))
        #expect(shipLook(props("running", done: 9, total: 3), stale: false).steps?.done == 3)
        #expect(shipLook(props("running", done: 0, total: 0), stale: false).steps == nil)
    }
}

@Suite struct ShipLinkTests {
    @Test func aLinkIntoTheAppNamesTheProjectAndNothingElseItWillDo() throws {
        let url = try #require(shipLink(folder: "/Users/me/My App & Co", publish: true))
        #expect(url.scheme == "lantern" && url.host == "ship")
        #expect(shipLinkTarget(url) == ShipLinkTarget(folder: "/Users/me/My App & Co", publish: true))
        #expect(shipLinkTarget(try #require(shipLink(folder: "/p", publish: false))) == ShipLinkTarget(folder: "/p", publish: false))
    }

    @Test func aFolderWithEveryAwkwardCharacterComesBackAsItWent() throws {
        for folder in ["/a b", "/a&b=c", "/ü/日本", "/a%20b", "/a?x=1#y", "/a+b"] {
            let url = try #require(shipLink(folder: folder, publish: false))
            #expect(shipLinkTarget(url)?.folder == folder, "\(folder)")
        }
    }

    @Test func onlyOurOwnShipLinkIsTaken() throws {
        for bad in ["https://ship?folder=/p", "lantern://pair?folder=/p", "lantern://ship", "lantern://ship?folder=", "lantern://ship?folder=/p&publish=maybe", "other://ship?folder=/p", "lantern://ship/extra?folder=/p"] {
            #expect(shipLinkTarget(URL(string: bad)!) == nil, "\(bad)")
        }
        #expect(shipLinkTarget(URL(string: "lantern://ship?folder=%2Fp")!) == ShipLinkTarget(folder: "/p", publish: false))
        // A folder that is a control character or too long is not a project.
        #expect(shipLinkTarget(URL(string: "lantern://ship?folder=%2Fa%0Ab")!) == nil)
        #expect(shipLinkTarget(URL(string: "lantern://ship?folder=" + String(repeating: "a", count: 2000))!) == nil)
    }

    @Test func aLinkNeverCarriesAnActionButPublishAsAQuestionToConfirm() throws {
        let url = try #require(shipLink(folder: "/p", publish: true))
        #expect(url.absoluteString == "lantern://ship?folder=%2Fp&publish=1")
    }
}
