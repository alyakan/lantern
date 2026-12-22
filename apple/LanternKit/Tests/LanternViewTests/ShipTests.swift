import LanternProtocol
import LanternView
import Testing

private func offer(_ action: String, _ which: String? = nil, version: String? = "0.1.191", build: Int? = 143, steps: [RemoteShipStep] = []) -> RemoteShipOffer {
    RemoteShipOffer(action: action, build: build, steps: steps, token: String(repeating: "a", count: 64), version: version, which: which)
}

private func ship(state: String = "ready", version: String? = "0.1.191", build: Int? = 143, needs: String = "both", offers: [RemoteShipOffer] = [], run: RemoteShipRun? = nil, busy: String? = nil, note: String? = nil, dev: Bool = false, draft: String = "ready") -> RemoteShip {
    RemoteShip(busy: busy, changes: [], draft: draft, draftNote: "Draft 0.1.191 is built", folder: "/p", installed: "0.1.189", installedDev: dev, moreChanges: false, needs: needs, nextBuild: build, nextVersion: version,
               note: note, offers: offers, problems: [], published: "0.1.190", recommended: "both", run: run, state: state, title: "Lantern")
}

@Suite struct ShipHeadlineTests {
    @Test func namesWhatWouldShipByWhatIsNeeded() {
        #expect(shipHeadline(ship(needs: "both")) == "Mac 0.1.191 + TestFlight 143")
        #expect(shipHeadline(ship(needs: "mac")) == "Mac 0.1.191")
        #expect(shipHeadline(ship(needs: "phone")) == "TestFlight 143")
        #expect(shipHeadline(ship(needs: "none")) == "Nothing to ship")
        #expect(shipHeadline(ship(version: nil, build: nil, needs: "both")) == "Mac + TestFlight")
    }

    @Test func labelsAnOfferByWhatItDoesAndNamesAPublish() {
        #expect(shipOfferLabel(offer("ship", "both")) == "Ship both")
        #expect(shipOfferLabel(offer("ship", "mac")) == "Mac only")
        #expect(shipOfferLabel(offer("ship", "phone")) == "TestFlight only")
        #expect(shipOfferLabel(offer("publish")) == "Publish 0.1.191")
        #expect(shipOfferLabel(offer("publish", version: nil)) == "Publish")
    }

    @Test func askingSaysWhatYouAreAboutToDoInPlainWords() {
        #expect(shipConfirmTitle(offer("ship", "both")) == "Ship Mac 0.1.191 + TestFlight 143?")
        #expect(shipConfirmTitle(offer("ship", "mac")) == "Ship Mac 0.1.191?")
        #expect(shipConfirmTitle(offer("ship", "phone")) == "Ship TestFlight 143?")
        #expect(shipConfirmTitle(offer("publish")) == "Publish Mac 0.1.191?")
        #expect(shipConfirmNote(offer("publish")).contains("everyone"))
        #expect(shipConfirmNote(offer("ship", "both")).contains("No Claude turn"))
    }

    @Test func aPhoneNeverOffersAnInstallOrARollBackWhateverTheMacSent() {
        let sent = [offer("ship", "both"), offer("install"), offer("rollback"), offer("publish"), offer("trust"), offer("ship", nil)]
        #expect(shipOffers(ship(offers: sent)).map(\.action) == ["ship", "publish"])
        #expect(shipOffers(ship(offers: sent)).map(\.which) == ["both", nil])
    }

    @Test func aRunGoingOrAnotherReleaseHoldingTheLockOffersNothingAndSaysWhy() {
        let going = RemoteShipRun(action: "ship", started: 1, state: "running", steps: [])
        let s = ship(state: "running", offers: [offer("ship", "both")], run: going)
        #expect(shipOffers(s).isEmpty)
        #expect(shipOffers(ship(offers: [offer("ship", "both")], busy: "Another release is running")).isEmpty)
        #expect(shipWhy(ship(busy: "Another release is running")) == "Another release is running")
        #expect(shipWhy(ship(state: "untrusted", note: "Trust this project's release recipe on your Mac first.")) == "Trust this project's release recipe on your Mac first.")
        #expect(shipWhy(ship(dev: true)) == "This Mac is running a build made from source, so its version says nothing about what is shipped.")
        #expect(shipWhy(ship()) == nil)
    }

    @Test func aRunsProgressIsItsStepsDoneOfAll() {
        let steps = [RemoteShipRunStep(label: "a", secs: 1, state: "done"), RemoteShipRunStep(label: "b", secs: 1, state: "running"), RemoteShipRunStep(label: "c", secs: 0, state: "waiting")]
        let run = RemoteShipRun(action: "ship", started: 1, state: "running", steps: steps)
        #expect(shipProgress(run) == ShipProgress(done: 1, total: 3, current: "b"))
        let failed = RemoteShipRun(action: "ship", started: 1, state: "failed", steps: [RemoteShipRunStep(label: "a", secs: 1, state: "done"), RemoteShipRunStep(label: "b", secs: 1, state: "failed"), RemoteShipRunStep(label: "c", secs: 0, state: "skipped")])
        #expect(shipProgress(failed) == ShipProgress(done: 1, total: 3, current: "b"))
    }
}
