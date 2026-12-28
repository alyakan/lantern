import Foundation
import LanternLink
import LanternNoise
import LanternProtocol
import LanternTestSupport
import Testing

@Suite("Pairing")
struct PairingConnectionTests {
    @Test func pairsWithTheMacACodeNamesSaysHelloWithThisPhonesNameAndKeepsTheMac() async throws {
        let r = Rig()
        try await r.conn.pair(offer(r.k))
        #expect(r.mac.hellos.first?.protocol == 1)
        #expect(r.mac.hellos.first?.deviceName == "Test phone")
        #expect(r.mac.hellos.first?.features == Session.phoneFeatures)
        #expect(r.store.mac == PairedMac(macKey: Base64URL.encode(r.k.macKey), deviceKey: Base64URL.encode(r.k.device.privateKey), hosts: ["192.168.1.20"], port: 47123, macName: "Test Mac"))
        #expect(r.last?.kind == "connected")
        #expect(r.last?.host == "192.168.1.20")
    }

    @Test func asksAndHearsAnswersAndErrorsComeBackAsErrors() async throws {
        let r = Rig(.pair, .init(answer: { req in
            if req == .listChats { return .array([.object(["slot": .string("a")])]) }
            throw FakeMacError("That chat isn't open on your Mac.")
        }))
        try await r.conn.pair(offer(r.k))
        let session = try #require(r.conn.current())
        #expect(try await session.ask(.listChats) == .array([.object(["slot": .string("a")])]))
        let error = await thrown { _ = try await session.ask(.wake(.init(slot: "x"))) }
        #expect(error?.contains("isn't open") == true)
    }

    @Test func hearsWhatTheMacPushes() async throws {
        let r = Rig()
        try await r.conn.pair(offer(r.k))
        r.mac.push(.chats(.init(chats: [])))
        #expect(await until { r.pushed.count == 1 })
        #expect(r.pushed == [.chats(.init(chats: []))])
    }

    /// The Mac pushes the chats, the plan and the usage the moment it lets the phone in. They reach the app only after it has been
    /// handed the connection (which starts it over for a new run of the Mac), or the plan, sent only when it changes, is wiped.
    @Test func whatTheMacPushesAsItLetsThePhoneInComesAfterTheConnectionIsHandedOver() async throws {
        var o = FakeMac.Options()
        o.afterWelcome = [.chats(.init(chats: [])), .plan(.init(resetsAt: nil, status: "allowed", used: 0.4))]
        let r = Rig(.pair, o)
        var pushedBeforeSession: Int?
        r.conn.onSession = { _ in pushedBeforeSession = r.pushed.count }
        try await r.conn.pair(offer(r.k))
        #expect(await until { r.pushed.count == 2 })
        #expect(pushedBeforeSession == 0)
    }

    /// A newer Mac may send something in a shape this phone can't read: that one message is skipped, not the whole link.
    @Test func aMessageThatDoesntDecodeIsSkippedAndTheLinkStaysOpen() async throws {
        let r = Rig()
        try await r.conn.pair(offer(r.k))
        let session = try #require(r.conn.current())
        r.mac.pushRaw(#"{"type":"chats","chats":"not a list"}"#)
        r.mac.push(.chats(.init(chats: [])))
        #expect(await until { r.pushed.count == 1 })
        #expect(r.pushed == [.chats(.init(chats: []))])
        #expect(session.isOpen)
    }

    /// An answer this phone can't read fails its own request at once, in words, and the link carries on.
    @Test func anAnswerThatDoesntDecodeFailsThatRequestAlone() async throws {
        var o = FakeMac.Options(answer: { _ in .array([]) })
        o.rawAnswer = { req, id in req == .listChats ? #"{"type":"response","id":\#(id),"error":5}"# : nil }
        let r = Rig(.pair, o)
        try await r.conn.pair(offer(r.k))
        let session = try #require(r.conn.current())
        let started = ContinuousClock.now
        let error = await thrown { _ = try await session.ask(.listChats) }
        #expect(error != nil)
        #expect(error?.contains("DecodingError") == false)
        #expect(ContinuousClock.now - started < .seconds(2))
        #expect(session.isOpen)
        #expect(try await session.ask(.listWaiting) == .array([]))
    }

    @Test func triesTheNextAddressWhenOneDoesntAnswer() async throws {
        let r = Rig(.pair, .init(reachable: ["10.0.0.5"]))
        try await r.conn.pair(offer(r.k, hosts: ["192.168.1.20", "10.0.0.5"]))
        #expect(r.mac.opened == ["192.168.1.20:47123", "10.0.0.5:47123"])
    }

    @Test func saysWhichSideToUpdateWhenTheMacSpeaksAnotherProtocolAndKeepsNothing() async {
        let r = Rig(.pair, .init(protocolVersion: 2))
        let error = await thrown { try await r.conn.pair(offer(r.k)) }
        #expect(error?.contains("Update the app") == true)
        #expect(r.store.mac == nil)
    }

    @Test func withNowhereToDialSaysTheCodeHasNoAddress() async {
        let r = Rig()
        let error = await thrown { try await r.conn.pair(offer(r.k, hosts: [])) }
        #expect(error?.contains("no address for your Mac") == true)
    }

    @Test func keepsTheAddressesTheMacSaysItHasNowTailscalesTooInPlaceOfTheCodes() async throws {
        let r = Rig(.pair, .init(hosts: ["192.168.1.20", "100.101.102.103"]))
        try await r.conn.pair(offer(r.k))
        #expect(r.store.mac?.hosts == ["192.168.1.20", "100.101.102.103"])
    }

    @Test func keepsTheAddressItPairedOverFirstEvenWhenTheMacDoesntListIt() async throws {
        let r = Rig(.pair, .init(reachable: ["10.0.2.2"], hosts: ["192.168.1.20", "100.101.102.103"]))
        try await r.conn.pair(offer(r.k, hosts: ["10.0.2.2"]))
        #expect(r.store.mac?.hosts == ["10.0.2.2", "192.168.1.20", "100.101.102.103"])
    }

    @Test func keepsTheCodesAddressesWhenAnOlderMacGivesNone() async throws {
        let r = Rig()
        try await r.conn.pair(offer(r.k, hosts: ["192.168.1.20", "10.0.0.5"]))
        #expect(r.store.mac?.hosts == ["192.168.1.20", "10.0.0.5"])
    }

    @Test func givesATailscaleAddressLongerToAnswerThanALocalOne() async throws {
        let r = Rig(.pair, .init(reachable: ["100.101.102.103"]))
        try await r.conn.pair(offer(r.k, hosts: ["192.168.1.20", "100.101.102.103"]))
        #expect(r.mac.opened == ["192.168.1.20:47123", "100.101.102.103:47123"])
        #expect(r.mac.openWaits == [.milliseconds(1500), .milliseconds(6000)])
    }
}

@Suite("The addresses kept for the Mac")
struct SavedHostsTests {
    @Test func areTheOneThatWorkedThenTheMacsListEachOnce() {
        #expect(savedHosts(worked: "100.1.2.3", told: ["192.168.1.20", "100.1.2.3"], before: ["10.0.0.5"]) == ["100.1.2.3", "192.168.1.20"])
        #expect(savedHosts(worked: "100.1.2.3", told: [], before: ["192.168.1.20", "100.1.2.3"]) == ["100.1.2.3", "192.168.1.20"])
        #expect(savedHosts(worked: "100.1.2.3", told: [], before: ["10.0.0.5"]) == ["100.1.2.3", "10.0.0.5"])
    }

    @Test func takeOnlyPlainAddressesAndNamesFromTheMacAndNoMoreThanEight() {
        let odd = ["ws://evil.example/x", "a b", "mac.local/..", "", "192.168.1.20", String(repeating: "x", count: 300)]
        #expect(savedHosts(worked: "100.1.2.3", told: odd, before: []) == ["100.1.2.3", "192.168.1.20"])
        let many = (0 ..< 20).map { "10.0.0.\($0)" }
        #expect(savedHosts(worked: "100.1.2.3", told: many, before: []).count == 8)
        #expect(savedHosts(worked: "100.1.2.3", told: many, before: []).first == "100.1.2.3")
    }

    @Test func tailscaleAddressesAreTheOnesIn100_64_0_0_10AndNoOthers() {
        for h in ["100.64.0.1", "100.101.102.103", "100.127.255.254"] { #expect(isTailnetHost(h), "\(h)") }
        for h in ["100.63.255.255", "100.128.0.1", "10.100.64.1", "192.168.1.20", "mac.local", "100.64.0", "100.100.100.100.1"] {
            #expect(!isTailnetHost(h), "\(h)")
        }
    }
}

@Suite("Staying connected")
struct StayingConnectedTests {
    @Test func withNoMacPairedItSaysSo() async {
        let r = Rig(.connect)
        await r.conn.start()
        #expect(r.states == [.unpaired])
    }

    @Test func connectsToThePairedMacAndComesBackAfterTheLinkDrops() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        r.mac.dropAll()
        #expect(await until { r.sessions.count == 2 && r.last?.kind == "connected" })
        r.conn.stop()
    }

    /// Connecting again (every launch), the chats, plan and usage the Mac pushes as it lets the phone in reach the app only after
    /// it has the connection: handed over later, it starts the Mac's run over and wipes the plan, which isn't sent again.
    @Test func whatTheMacPushesAsItLetsThePhoneInComesAfterTheConnectionIsHandedOver() async {
        var o = FakeMac.Options()
        o.afterWelcome = [.chats(.init(chats: [])), .plan(.init(resetsAt: nil, status: "allowed", used: 0.4))]
        let r = Rig(.connect, o)
        r.store.mac = paired(r.k)
        var pushedBeforeSession: Int?
        r.conn.onSession = { _ in pushedBeforeSession = r.pushed.count }
        await r.conn.start()
        #expect(await until { r.pushed.count == 2 })
        #expect(pushedBeforeSession == 0)
        r.conn.stop()
    }

    @Test func aPhonePairedBeforeTheMacWasOnTailscalePicksTheAddressUpWhenItConnects() async {
        let r = Rig(.connect, .init(hosts: ["192.168.1.20", "100.101.102.103"]))
        r.store.mac = paired(r.k)
        await r.conn.start()
        #expect(await until { r.store.mac?.hosts == ["192.168.1.20", "100.101.102.103"] })
        #expect(r.store.mac?.macName == "Test Mac")
        r.conn.stop()
    }

    @Test func aPhoneStartedAgainDialsFirstTheAddressThatWorked() async {
        let o = FakeMac.Options(reachable: ["100.101.102.103"], hosts: ["192.168.1.20", "100.101.102.103"])
        let first = Rig(.connect, o)
        first.store.mac = paired(first.k, hosts: ["192.168.1.20", "100.101.102.103"])
        await first.conn.start()
        #expect(await until { first.store.mac?.hosts == ["100.101.102.103", "192.168.1.20"] })
        first.conn.stop()
        // A new Connection, as after the app was killed: nothing but the saved Mac to go on.
        let mac = FakeMac(.connect, o)
        let again = Connection(transport: mac, store: first.store, deviceName: "Test phone", appVersion: "1.0")
        let k = first.k
        again.newKey = { k.device }
        again.fixedEphemeral = k.ephemeral
        await again.start()
        #expect(await until { again.current() != nil })
        #expect(mac.opened == ["100.101.102.103:47123"])
        again.stop()
    }

    @Test func anOlderMacThatGivesNoAddressesLeavesTheSavedOnesAlone() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        await settle()
        #expect(r.store.mac?.hosts == ["192.168.1.20"])
        r.conn.stop()
    }

    @Test func aMacForgottenWhileItWasConnectingIsntSavedAgain() async {
        let r = Rig(.connect, .init(hosts: ["192.168.1.20", "100.101.102.103"]))
        r.store.mac = paired(r.k)
        await r.conn.start()
        await r.conn.forget()
        await sleep(50)
        #expect(r.store.mac == nil)
    }

    @Test func afterADropItTriesFirstTheAddressThatWorked() async {
        let r = Rig(.connect, .init(reachable: ["100.101.102.103"], hosts: ["192.168.1.20", "100.101.102.103"]))
        r.store.mac = paired(r.k, hosts: ["192.168.1.20", "100.101.102.103"])
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        #expect(r.mac.opened == ["192.168.1.20:47123", "100.101.102.103:47123"])
        r.mac.dropAll()
        #expect(await until { r.mac.opened.count == 3 && r.last?.kind == "connected" })
        #expect(Array(r.mac.opened.dropFirst(2)) == ["100.101.102.103:47123"])
        r.conn.stop()
    }

    @Test func waitsLongerEachTimeTheMacCantBeReachedUpTo30Seconds() async {
        let r = Rig(.connect, .init(reachable: []))
        r.store.mac = paired(r.k)
        await r.conn.start()
        #expect(await until { r.waits.count >= 8 })
        r.conn.stop()
        #expect(Array(r.waits.prefix(8)) == Connection.backoff + [.seconds(30), .seconds(30)])
        #expect(r.states.first { $0.kind == "offline" }?.reason?.contains("Can't reach Test Mac") == true)
    }

    @Test func dialsWhereBonjourFoundItsOwnMacAndIgnoresOtherMacs() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        let mine = macId(Base64URL.encode(r.k.macKey))
        r.conn.discovery = StaticDiscovery([Found(host: "192.168.1.99", port: 47123, id: "someoneelse"), Found(host: "192.168.1.50", port: 47123, id: mine)])
        // The address kept doesn't answer: the one Bonjour found for this Mac does.
        r.mac.o.reachable = ["192.168.1.50"]
        await r.conn.start()
        #expect(await until { r.last?.host == "192.168.1.50" })
        #expect(!r.mac.opened.contains("192.168.1.99:47123"))
        r.conn.stop()
    }

    @Test func aKeychainThatWontGiveTheMacsDetailsIsAskedAgain() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        r.store.locked = true
        await r.conn.start()
        #expect(await until { r.last?.kind == "offline" })
        #expect(r.last?.retryIn != nil)
        r.store.locked = false
        #expect(await until { r.last?.kind == "connected" })
        r.conn.stop()
    }

    @Test func forgettingTheMacStopsAndSaysItIsUnpaired() async throws {
        let r = Rig()
        try await r.conn.pair(offer(r.k))
        await r.conn.forget()
        #expect(r.store.mac == nil)
        #expect(r.last == .unpaired)
    }
}

struct StaticDiscovery: Discovery {
    let found: [Found]
    init(_ found: [Found]) { self.found = found }
    func find(within _: Duration) async -> [Found] { found }
}

@Suite("What goes wrong around a connection")
struct ConnectionTroubleTests {
    @Test func anImpostorAtOneAddressDoesntStopPairingAtTheNext() async throws {
        let r = Rig(.pair, transport: RouteTransport(["10.0.0.9": FakeMac(.impostor), "192.168.1.20": FakeMac(.pair)]))
        try await r.conn.pair(offer(r.k, hosts: ["10.0.0.9", "192.168.1.20"]))
        #expect(r.last?.host == "192.168.1.20")
        #expect(r.store.mac?.macKey == Base64URL.encode(r.k.macKey))
    }

    @Test func anImpostorAloneIsRefusedAndNothingIsKept() async {
        let r = Rig(.pair, transport: RouteTransport(["10.0.0.9": FakeMac(.impostor)]))
        let error = await thrown { try await r.conn.pair(offer(r.k, hosts: ["10.0.0.9"])) }
        #expect(error?.contains("isn't the Mac you paired with") == true)
        #expect(r.store.mac == nil)
    }

    @Test func startingTwiceRunsOneLoopAndOpensOneConnection() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        async let a: Void = r.conn.start()
        async let b: Void = r.conn.start()
        _ = await (a, b)
        #expect(await until { r.last?.kind == "connected" })
        await r.conn.start()
        await settle()
        #expect(r.mac.opened.count == 1)
        r.conn.stop()
    }

    @Test func comingBackToTheForegroundTriesAgainAtOnceInsteadOfFinishingThePause() async {
        let r = Rig(.connect, .init(reachable: []))
        r.store.mac = paired(r.k)
        r.conn.wait = forever
        await r.conn.start()
        #expect(await until { r.states.contains { $0.kind == "offline" } })
        #expect(r.mac.opened.count == 1)
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        r.conn.stop()
    }

    @Test func comingBackOnALinkThatDiedWhileAwayDialsAgain() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        r.conn.probeWait = .milliseconds(20)
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        r.mac.silent = true
        r.conn.resume()
        await sleep(60)
        r.mac.silent = false
        #expect(await until { r.mac.opened.count == 2 && r.last?.kind == "connected" })
        r.conn.stop()
    }

    @Test func aLinkThatGoesSilentWhileTheAppStaysInFrontIsFoundAndDialledAgain() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        r.conn.probeWait = .milliseconds(20)
        r.conn.heartbeat = .milliseconds(5)
        var beats = 0
        r.conn.onHeartbeat = { _ in beats += 1 }
        r.conn.wait = { try? await Task.sleep(for: $0) }
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        r.conn.watch(inFront: true)
        // While it answers the checks keep it, and say so.
        #expect(await until { beats > 0 })
        await sleep(60)
        #expect(r.mac.opened.count == 1)
        #expect(r.mac.requests.contains(.listWaiting))
        r.mac.silent = true
        // It stays silent until the phone has dialled again: a slow machine once let it answer before a check had run out.
        #expect(await until { r.mac.opened.count >= 2 })
        r.mac.silent = false
        #expect(await until { r.last?.kind == "connected" })
        r.conn.watch(inFront: false)
        r.conn.stop()
    }

    @Test func comingBackOnALinkThatStillAnswersKeepsIt() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        // Long: the answer has to come first, and a slow machine once took more than 20 ms over it.
        r.conn.probeWait = .seconds(5)
        var stillUp = 0
        r.conn.onStillUp = { _ in stillUp += 1 }
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        r.conn.resume()
        #expect(await until { stillUp == 1 })
        #expect(r.mac.opened.count == 1)
        #expect(r.mac.requests.contains(.listWaiting))
        r.conn.stop()
    }

    @Test func comingBackOnALinkThePhoneCantWriteToDialsAgain() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        r.conn.probeWait = .milliseconds(20)
        var stillUp = 0
        r.conn.onStillUp = { _ in stillUp += 1 }
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        r.mac.broken = true
        r.conn.resume()
        await settle()
        r.mac.broken = false
        #expect(await until { r.mac.opened.count == 2 })
        #expect(stillUp == 0)
        r.conn.stop()
    }

    @Test func comingBackOnALinkBusyCatchingUpWaitsWhileItKeepsComing() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        // The wait is far shorter than the frames together (14 × 50 ms = 700 ms > 500 ms), or the test proves nothing:
        // a slow machine once let a gap between frames pass the wait and the probe wrongly called the Mac gone.
        r.conn.probeWait = .milliseconds(500)
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        // The answer is held up behind a catch-up, but the catch-up keeps coming: well past the wait, the link is kept.
        r.mac.silent = true
        r.conn.resume()
        for _ in 0 ..< 14 {
            r.mac.push(.chats(.init(chats: [])))
            await sleep(50)
        }
        #expect(r.mac.opened.count == 1)
        r.conn.stop()
    }

    @Test func comingBackToAFewFramesAlreadyOnTheirWayThenNothingDialsAgain() async {
        let r = Rig(.connect)
        r.store.mac = paired(r.k)
        r.conn.probeWait = .milliseconds(20)
        await r.conn.start()
        #expect(await until { r.last?.kind == "connected" })
        r.mac.silent = true
        r.conn.resume()
        r.mac.push(.chats(.init(chats: [])))
        r.mac.push(.chats(.init(chats: [])))
        await sleep(60)
        r.mac.silent = false
        #expect(await until { r.mac.opened.count == 2 })
        r.conn.stop()
    }

    @Test func aMacThatLetsThePhoneInAndDropsItAtOnceIsTriedAgainAfterAPause() async {
        let r = Rig(.connect, .init(dropAfterWelcome: true))
        r.store.mac = paired(r.k)
        await r.conn.start()
        #expect(await until { r.waits.count >= 3 })
        r.conn.stop()
        #expect(Array(r.waits.prefix(3)) == Array(Connection.backoff.prefix(3)))
        #expect(r.states.contains { $0.kind == "offline" })
    }

    @Test func aMacThatClosesOnAWrongCodeIsSaidSoAndTheLinkIsLetGo() async {
        let k = MacCase.pair.phone
        let mac = FakeMac(.pair, .init(reachable: ["192.168.1.20"]))
        let r = Rig(.pair, transport: mac)
        r.conn.fixedEphemeral = [UInt8](repeating: 5, count: 32)
        let error = await thrown { try await r.conn.pair(offer(k, secret: [UInt8](repeating: 0, count: 32))) }
        #expect(error?.contains("didn't take this code") == true)
        #expect(r.store.mac == nil)
    }

    @Test func aMacThatRefusesTheCodeEndsPairingThere() async {
        let first = FakeMac(.pair)
        let second = FakeMac(.pair, .init(reachable: []))
        let r = Rig(.pair, transport: RouteTransport(["10.0.0.9": first, "192.168.1.20": second]))
        r.conn.fixedEphemeral = [UInt8](repeating: 5, count: 32)
        // The secret is wrong, so the Mac at 10.0.0.9 closes on the first message: the code is spent, whatever 192.168.1.20 says.
        let error = await thrown { try await r.conn.pair(offer(r.k, hosts: ["10.0.0.9", "192.168.1.20"], secret: [UInt8](repeating: 0, count: 32))) }
        #expect(error?.contains("didn't take this code") == true)
        #expect(first.opened.count == 1)
        #expect(second.opened.isEmpty)
        // Nothing was paired before, so it is back to waiting for a code.
        #expect(await until { r.last == .unpaired })
    }

    @Test func aCodeThatFailsDoesntTakeAPairedPhoneOffItsOwnMac() async {
        let kc = MacCase.connect.phone
        let kp = MacCase.pair.phone
        let mine = FakeMac(.connect)
        let r = Rig(.connect, transport: RouteTransport(["192.168.1.20": mine, "10.0.0.9": FakeMac(.pair)]))
        r.store.mac = paired(kc, name: "My Mac")
        r.conn.newKey = { kp.device }
        await r.conn.start()
        #expect(await until { r.last?.host == "192.168.1.20" })
        // Someone's link names another Mac, and its code doesn't work.
        let error = await thrown { try await r.conn.pair(offer(kp, hosts: ["10.0.0.9"], secret: [UInt8](repeating: 0, count: 32))) }
        #expect(error?.contains("didn't take this code") == true)
        #expect(await until { mine.opened.count == 2 && r.last?.host == "192.168.1.20" })
        #expect(r.store.mac?.macName == "My Mac")
        r.conn.stop()
    }

    @Test func aMacThatSaysNothingAtOneAddressLeavesTheNextAddressToBeTried() async throws {
        let mac = FakeMac(.pair)
        // Accepts the connection and never answers, like a Mac that is asleep behind an address.
        let r = Rig(.pair, transport: AsleepAt("10.0.0.9", else: mac))
        r.conn.stepWait = .milliseconds(50)
        try await r.conn.pair(offer(r.k, hosts: ["10.0.0.9", "192.168.1.20"]))
        #expect(r.last?.host == "192.168.1.20")
    }
}

/// One address takes the connection and never answers; the rest go to a fake Mac.
struct AsleepAt: Transport {
    let host: String
    let mac: FakeMac
    init(_ host: String, else mac: FakeMac) {
        self.host = host
        self.mac = mac
    }

    func open(host: String, port: Int, within: Duration) async throws -> any Link {
        if host == self.host { return QueueLink(send: { _ in }, close: {}) }
        return try await mac.open(host: host, port: port, within: within)
    }

    func openSecure(host: String, port: Int, within: Duration) async throws -> any Link {
        try await mac.openSecure(host: host, port: port, within: within)
    }
}

@Suite("An address typed in")
struct TypedAddressTests {
    /// Away from home: the Wi-Fi address kept from pairing doesn't answer, the Mac's Tailscale address does.
    private func stuckAway() -> Rig {
        let r = Rig(.connect, .init(reachable: ["100.90.157.106"]))
        r.store.mac = paired(r.k, hosts: ["192.168.68.107"])
        // A pause that never ends by itself: only the typed address can start the next try.
        r.conn.wait = forever
        return r
    }

    @Test func isDialledAtOnceAndKeptFirst() async {
        let r = stuckAway()
        await r.conn.start()
        #expect(await until { r.states.contains { $0.kind == "offline" } })
        #expect(r.mac.opened == ["192.168.68.107:47123"])
        #expect(await r.conn.useAddress(" 100.90.157.106 ") == nil)
        #expect(await until { r.last?.kind == "connected" })
        #expect(r.mac.opened.dropFirst().first == "100.90.157.106:47123")
        #expect(r.last?.host == "100.90.157.106")
        #expect(r.store.mac?.hosts.first == "100.90.157.106")
        #expect(r.store.mac?.hosts.contains("192.168.68.107") == true)
        r.conn.stop()
    }

    @Test func thatIsntAnAddressIsRefusedAndNothingKeptChanges() async {
        let r = stuckAway()
        for odd in ["", "a b", "ws://100.90.157.106", "100.90.157.106:47123", String(repeating: "x", count: 300)] {
            #expect(await r.conn.useAddress(odd)?.contains("address") == true, "\(odd)")
        }
        #expect(r.store.mac?.hosts == ["192.168.68.107"])
        #expect(r.mac.opened.isEmpty)
    }
}
