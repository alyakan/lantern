import Foundation
import LanternProtocol

// What the phone's Ship card says, worked out from what the Mac sent (RemoteShip). Every text in a RemoteShip came from the
// repository or a script on the Mac, so it is shown as plain words; the numbers and the words for an action are made here.

/// What would ship, by what the changes need: "Mac 0.1.191 + TestFlight 143".
public func shipHeadline(_ s: RemoteShip) -> String {
    let mac = s.nextVersion.map { "Mac \($0)" } ?? "Mac"
    let phone = s.nextBuild.map { "TestFlight \($0)" } ?? "TestFlight"
    switch s.needs {
    case "both": return "\(mac) + \(phone)"
    case "mac": return mac
    case "phone": return phone
    default: return "Nothing to ship"
    }
}

/// The button for an offer.
public func shipOfferLabel(_ o: RemoteShipOffer) -> String {
    if o.action == "publish" { return o.version.map { "Publish \($0)" } ?? "Publish" }
    switch o.which {
    case "mac": return "Mac only"
    case "phone": return "TestFlight only"
    default: return "Ship both"
    }
}

/// What is shipped or published by an offer, in the words of its headline.
private func shipOfferWhat(_ o: RemoteShipOffer) -> String {
    let mac = o.version.map { "Mac \($0)" } ?? "Mac"
    let phone = o.build.map { "TestFlight \($0)" } ?? "TestFlight"
    if o.action == "publish" { return mac }
    switch o.which {
    case "mac": return mac
    case "phone": return phone
    default: return "\(mac) + \(phone)"
    }
}

/// The question a confirm asks.
public func shipConfirmTitle(_ o: RemoteShipOffer) -> String {
    "\(o.action == "publish" ? "Publish" : "Ship") \(shipOfferWhat(o))?"
}

/// What a confirm says will happen, in a sentence or two.
public func shipConfirmNote(_ o: RemoteShipOffer) -> String {
    o.action == "publish"
        ? "This makes the draft public: everyone on Lantern is offered the update. It can be held back afterwards, but not taken back from anyone who has installed it."
        : "Your Mac runs the steps below, one after another. No Claude turn runs: only these commands, from the project's release recipe."
}

/// What a phone may start: a ship or a publish, never an install or a roll back, and nothing while a run goes or another release
/// holds the lock. Whatever else the Mac sent is ignored here as it is on the Mac.
public func shipOffers(_ s: RemoteShip) -> [RemoteShipOffer] {
    guard s.state != "running", s.busy == nil else { return [] }
    return s.offers.filter { shipPhoneMay($0) }
}

/// Whether an offer is one a phone may start: a publish, or a ship that names which release.
public func shipPhoneMay(_ o: RemoteShipOffer) -> Bool {
    switch (o.action, o.which) {
    case ("publish", nil): true
    case ("ship", "both"?), ("ship", "mac"?), ("ship", "phone"?): true
    default: false
    }
}

/// Why nothing can be started, when there is a reason worth saying.
public func shipWhy(_ s: RemoteShip) -> String? {
    if let busy = s.busy { return busy }
    if s.state == "untrusted" || s.state == "none", let note = s.note { return note }
    if s.installedDev { return "This Mac is running a build made from source, so its version says nothing about what is shipped." }
    return nil
}

public struct ShipProgress: Equatable, Sendable {
    public var done: Int
    public var total: Int
    /// The step in progress, or the one that failed.
    public var current: String?

    public init(done: Int, total: Int, current: String?) {
        self.done = done
        self.total = total
        self.current = current
    }
}

public func shipProgress(_ run: RemoteShipRun) -> ShipProgress {
    let current = run.steps.first { $0.state == "running" } ?? run.steps.first { $0.state == "failed" }
    return ShipProgress(done: run.steps.filter { $0.state == "done" }.count, total: run.steps.count, current: current?.label)
}
