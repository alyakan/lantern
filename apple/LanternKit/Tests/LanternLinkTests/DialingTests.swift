import Foundation
import LanternLink
import LanternNoise
import LanternProtocol
import LanternTestSupport
import Testing

private let a = "192.168.1.20", b = "10.0.0.5"
private let never: Duration = .seconds(3600)

/// A Rig paired with a Mac kept at `hosts`.
private func rig(_ hosts: [String] = [a], _ o: FakeMac.Options = .init(), transport: (any Transport)? = nil) -> Rig {
    let r = Rig(.connect, o, transport: transport)
    r.store.mac = paired(r.k, hosts: hosts)
    return r
}

/// Comes in, and says when it has.
private func connect(_ r: Rig) async {
    await r.conn.start()
    #expect(await until({ r.conn.current() != nil }, tries: 1200))
}

extension Rig {
    /// What it said after it first said it was connected.
    fileprivate var since: [String] {
        Array(states.map(\.kind).drop { $0 != "connected" }.dropFirst())
    }
}

private func options(_ change: (inout FakeMac.Options) -> Void) -> FakeMac.Options {
    var o = FakeMac.Options()
    change(&o)
    return o
}

/// A search that says nothing until its time is up, as one on a network with no Mac does.
private struct SilentSearch: Discovery {
    func find(within: Duration) async -> [Found] {
        try? await Task.sleep(for: within)
        return []
    }
}

/// A search that finds at once and goes on looking.
private struct EarlySearch: Discovery {
    let found: [Found]
    func find(within: Duration) async -> [Found] {
        try? await Task.sleep(for: within)
        return found
    }

    func find(within: Duration, saw: @escaping (Found) -> Void) async {
        for f in found { saw(f) }
        try? await Task.sleep(for: within)
    }
}

@Suite("Dialling every address at once", .serialized)
struct DialingTests {
    @Test func aMacThatTakesTwoAndAHalfSecondsToAnswerStillGetsConnected() async {
        let r = rig([a], options { $0.openDelay = [a: .milliseconds(2500)] })
        await r.conn.start()
        #expect(await until({ r.last?.kind == "connected" }, tries: 1200))
        r.conn.stop()
    }

    @Test func aDeadFirstAddressCostsUnderASecond() async {
        let r = rig([a, b], options { $0.openDelay = [a: never] })
        let started = ContinuousClock.now
        await connect(r)
        #expect(ContinuousClock.now - started < .seconds(1))
        #expect(r.last?.host == b)
        r.conn.stop()
    }

    @Test func twoAddressesThatBothReachTheMacEndAsOneLinkAfterOneHandshake() async {
        let both = Duration.milliseconds(400)
        let r = rig([a, b], options { $0.openDelay = [a: both, b: both] })
        await connect(r)
        await sleep(600)
        #expect(Set(r.mac.opened) == ["\(a):47123", "\(b):47123"])
        #expect(r.mac.openLinks == 1)
        #expect(r.mac.hellos.count == 1)
        #expect(r.sessions.count == 1)
        r.conn.stop()
    }

    /// The Mac takes only four handshakes at once, and a socket holds a place from the moment it opens.
    @Test func noMoreThanThreeSocketsStandUnfinished() async {
        let hosts = (1 ... 6).map { "10.0.0.\($0)" }
        let r = rig(hosts, options { $0.answerDelay = .milliseconds(300) })
        r.conn.stagger = .milliseconds(5)
        r.conn.headStart = .milliseconds(20)
        await connect(r)
        await sleep(400)
        #expect(r.mac.mostUnfinished <= 3)
        #expect(r.mac.openLinks == 1)
        r.conn.stop()
    }

    @Test func aSocketThatOpensAndSaysNothingDoesntHoldTheRest() async {
        let mac = FakeMac(.connect)
        let r = rig([a, b], transport: AsleepAt(a, else: mac))
        await r.conn.start()
        #expect(await until({ r.last?.host == b }, tries: 800))
        r.conn.stop()
    }

    /// Its turn has passed by the time it opens: it goes at once, not after the silent one has had its whole time.
    @Test func anAddressThatOpensAfterTheSilentOnesHeadStartIsTakenAtOnce() async {
        let mac = FakeMac(.connect, options { $0.openDelay = [b: .milliseconds(600)] })
        let r = rig([a, b], transport: AsleepAt(a, else: mac))
        r.conn.stagger = .milliseconds(10)
        r.conn.headStart = .milliseconds(100)
        await r.conn.start()
        #expect(await until({ r.last?.host == b }, tries: 400))
        r.conn.stop()
    }

    @Test func aWrongKeyAtOneAddressDoesntStopTheOthers() async {
        let mine = FakeMac(.connect)
        let r = rig([a, b], transport: RouteTransport([a: FakeMac(.impostor), b: mine]))
        await connect(r)
        #expect(r.last?.host == b)
        r.conn.stop()
    }

    @Test func theAddressThatWorkedIsDialledWithoutWaitingForBonjour() async {
        let r = rig()
        r.conn.discovery = SilentSearch()
        await r.conn.start()
        #expect(await until({ !r.mac.opened.isEmpty }, tries: 60))
        r.conn.stop()
    }

    @Test func whatBonjourFindsIsDialledAsItFindsIt() async {
        let r = rig([a], options { $0.openDelay = [a: never] })
        let mine = macId(Base64URL.encode(r.k.macKey))
        r.conn.discovery = EarlySearch(found: [Found(host: "192.168.1.99", port: 47123, id: "someoneelse"), Found(host: "192.168.1.50", port: 47123, id: mine)])
        let started = ContinuousClock.now
        await connect(r)
        #expect(ContinuousClock.now - started < .seconds(1))
        #expect(r.last?.host == "192.168.1.50")
        #expect(!r.mac.opened.contains("192.168.1.99:47123"))
        r.conn.stop()
    }

    /// Anyone on the Wi-Fi can advertise the Mac's id (the start of its public key): what they name must not crowd out the
    /// address kept. The key still keeps them out, so all they could do is stop the phone getting in.
    @Test func manyBonjourRecordsOfTheMacsIdLeaveRoomForTheAddressKept() async {
        let mac = FakeMac(.connect, options { $0.openDelay = [a: .milliseconds(400)] })
        let silent = Silent(prefix: "192.168.9.", else: mac)
        let r = rig([a], transport: silent)
        let mine = macId(Base64URL.encode(r.k.macKey))
        r.conn.discovery = EarlySearch(found: (1 ... 20).map { Found(host: "192.168.9.\($0)", port: 47123, id: mine) })
        await r.conn.start()
        #expect(await until({ r.last?.host == a }, tries: 800))
        #expect(silent.opened <= 2)
        r.conn.stop()
    }

    @Test func stoppingClosesEveryLinkBeingTried() async {
        let r = rig([a, b], options { $0.answerDelay = .seconds(1) })
        await r.conn.start()
        #expect(await until { !r.mac.opened.isEmpty })
        await sleep(100)
        r.conn.stop()
        await sleep(100)
        #expect(r.mac.openLinks == 0)
    }
}

@Suite("A link that is late", .serialized)
struct LateLinkTests {
    @Test func aLateCheckAnswerDoesNotDropTheSession() async {
        let r = rig([a], options { $0.afterWelcome = [.chats(.init(chats: []))] })
        await connect(r)
        #expect(await until { r.pushed.count == 1 })
        let session = r.conn.current()
        var stillUp = 0
        r.conn.onStillUp = { _ in stillUp += 1 }
        r.conn.probeWait = .milliseconds(50)
        r.conn.resumeWait = .milliseconds(50)
        r.mac.o.answerDelay = .milliseconds(150)
        r.conn.resume()
        #expect(await until({ stillUp == 1 }))
        await sleep(600)
        #expect(r.conn.current() === session)
        #expect(!r.since.contains("connecting") && !r.since.contains("offline"))
        #expect(r.mac.openLinks == 1)
        #expect(r.sessions.count == 1)
        // What the link dialled beside it was told as it came in never reached the app.
        #expect(r.pushed.count == 1)
        r.conn.stop()
    }

    @Test func aDeadLinkIsReplacedInAFewSecondsWithoutSayingSoAndTwoLinksEndAsOne() async {
        let r = rig()
        await connect(r)
        r.mac.deafen()
        r.conn.resume()
        #expect(await until({ r.sessions.count == 2 }, tries: 1000))
        await sleep(100)
        #expect(r.mac.openLinks == 1)
        #expect(!r.since.contains("connecting") && !r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func onlyWhenNeitherAnswersForAWhileDoesItSayOffline() async {
        let r = rig()
        await connect(r)
        r.conn.probeWait = .milliseconds(50)
        r.conn.resumeWait = .milliseconds(50)
        r.conn.giveUpWait = .milliseconds(800)
        r.mac.deafen()
        r.mac.o.reachable = []
        r.conn.resume()
        await sleep(400)
        #expect(r.last?.kind == "connected")
        #expect(await until { r.last?.kind == "offline" })
        #expect(r.conn.current() == nil)
        #expect(r.mac.openLinks == 0)
        r.conn.stop()
    }

    @Test func aLinkTheMacClosesWhileAnotherIsBeingDialledIsReplacedByThatOne() async {
        let r = rig()
        await connect(r)
        r.conn.probeWait = .milliseconds(20)
        r.conn.resumeWait = .milliseconds(20)
        r.mac.deafen()
        r.mac.o.answerDelay = .milliseconds(150)
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        r.mac.drop(0)
        #expect(await until { r.sessions.count == 2 && r.last?.kind == "connected" })
        await sleep(200)
        #expect(r.mac.opened.count == 2)
        #expect(r.mac.openLinks == 1)
        r.conn.stop()
    }

    /// The Keychain can refuse for a moment (a locked phone) just when another link was to be dialled beside a late one.
    @Test func aLateLinkGivenUpIsStillDialledAgainWhenTheKeychainRefusedBeforeIt() async {
        let r = rig()
        await connect(r)
        r.conn.probeWait = .milliseconds(20)
        r.conn.resumeWait = .milliseconds(20)
        r.conn.giveUpWait = .milliseconds(200)
        r.mac.deafen()
        r.store.locked = true
        r.conn.resume()
        #expect(await until { r.conn.current() == nil })
        r.store.locked = false
        #expect(await until { r.conn.current() != nil })
        r.conn.stop()
    }

    @Test func aLateLinkThatClosesAfterTheKeychainRefusedTheOneBesideItIsDialledAgain() async {
        let r = rig()
        await connect(r)
        r.conn.probeWait = .milliseconds(20)
        r.conn.resumeWait = .milliseconds(20)
        r.mac.deafen()
        r.store.locked = true
        r.conn.resume()
        await sleep(200)
        r.store.locked = false
        r.mac.drop(0)
        #expect(await until { r.sessions.count == 2 })
        r.conn.stop()
    }

    @Test func checksDontStackOneReplacementOnAnother() async {
        let r = rig()
        r.conn.wait = { try? await Task.sleep(for: $0) }
        await connect(r)
        r.conn.probeWait = .milliseconds(20)
        r.conn.heartbeat = .milliseconds(5)
        r.mac.deafen()
        r.mac.o.openDelay = [a: never]
        r.conn.watch(inFront: true)
        await sleep(300)
        #expect(r.mac.opened.count == 2)
        r.conn.watch(inFront: false)
        r.conn.stop()
    }

    /// A send waiting on the link being replaced is told it was lost while that link is still the one in use, so it goes again on
    /// the new one.
    @Test func theOldLinksAsksFailBeforeTheNewOneIsHandedOver() async {
        let r = rig()
        await connect(r)
        var order: [String] = []
        r.conn.onSession = { _ in order.append("new link") }
        r.conn.probeWait = .milliseconds(20)
        r.conn.resumeWait = .milliseconds(20)
        r.mac.deafen()
        let old = r.conn.current()!
        Task {
            _ = try? await old.ask(.listChats)
            order.append("ask failed")
        }
        r.conn.resume()
        #expect(await until { order.count == 2 })
        #expect(order == ["ask failed", "new link"])
        r.conn.stop()
    }
}

@Suite("The network changing under the phone", .serialized)
struct NetworkChangeTests {
    /// The camera's permission, or a VPN coming on, can bring either of these while a code is being paired.
    @Test func neitherThatNorComingToTheFrontInterruptsPairing() async throws {
        let r = Rig(.pair, .init(answer: { _ in .array([]) }))
        r.mac.o.answerDelay = .milliseconds(100)
        let pairing = Task { try await r.conn.pair(offer(r.k)) }
        await sleep(30)
        r.conn.networkChanged()
        r.conn.resume()
        try await pairing.value
        #expect(r.last?.kind == "connected")
        r.conn.stop()
    }

    @Test func dialsAtOnceWhenTheLinkDiedWithIt() async {
        let r = rig()
        await connect(r)
        r.mac.deafen()
        r.conn.networkChanged()
        #expect(await until({ r.sessions.count == 2 }, tries: 200))
        #expect(!r.since.contains("connecting") && !r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func keepsALinkThatStillAnswers() async {
        let r = rig()
        await connect(r)
        let session = r.conn.current()
        r.conn.networkChanged()
        await sleep(300)
        #expect(r.mac.requests.contains(.listWaiting))
        #expect(r.conn.current() === session)
        #expect(r.mac.openLinks == 1)
        #expect(r.since.isEmpty)
        r.conn.stop()
    }

    @Test func doesntWaitOutThePauseBetweenTries() async {
        let r = rig([a], .init(reachable: []))
        r.conn.wait = forever
        await r.conn.start()
        #expect(await until { r.last?.kind == "offline" })
        #expect(r.mac.opened.count == 1)
        r.conn.networkChanged()
        #expect(await until { r.mac.opened.count == 2 })
        r.conn.stop()
    }

    @Test func startsATryAfreshThatWasStuckOnTheOldNetwork() async {
        let r = rig([a], options { $0.openDelay = [a: never] })
        await r.conn.start()
        #expect(await until { r.mac.opened.count == 1 })
        r.mac.o.openDelay = [:]
        r.conn.networkChanged()
        #expect(await until({ r.last?.kind == "connected" }))
        r.conn.stop()
    }

    @Test func comingToTheFrontStartsAgainFromTheShortestPause() async {
        let r = rig([a], .init(reachable: []))
        var n = 0
        r.conn.wait = { d in
            r.waits.append(d)
            n += 1
            if n < 4 { await Task.yield() } else { try? await Task.sleep(for: never) }
        }
        await r.conn.start()
        #expect(await until { r.waits.count == 4 })
        r.conn.resume()
        #expect(await until { r.waits.count >= 5 })
        #expect(r.waits.count >= 5 && r.waits[4] == .seconds(1))
        r.conn.stop()
    }

    /// The system reports the network often; only a different one is a change, and its first report is where things stand.
    @Test func onlyADifferentNetworkIsAChange() {
        var filter = PathFilter()
        let said = ["wifi", "wifi", "cellular", "cellular", "wifi"].map { filter.isChange($0) }
        #expect(said == [false, false, true, false, true])
    }
}

/// Addresses starting `prefix` take the connection and say nothing; the rest go to a fake Mac.
private final class Silent: Transport {
    let prefix: String
    let mac: FakeMac
    private(set) var opened = 0
    init(prefix: String, else mac: FakeMac) {
        self.prefix = prefix
        self.mac = mac
    }

    func openSecure(host: String, port: Int, within: Duration) async throws -> any Link {
        try await mac.openSecure(host: host, port: port, within: within)
    }

    func open(host: String, port: Int, within: Duration) async throws -> any Link {
        guard host.hasPrefix(prefix) else { return try await mac.open(host: host, port: port, within: within) }
        opened += 1
        return QueueLink(send: { _ in }, close: {})
    }
}

/// How a request ended.
private final class Asked {
    var error: (any Error)?
    var done = false
}

private func ask(_ session: Session, _ request: Request) -> Asked {
    let asked = Asked()
    Task {
        do { _ = try await session.ask(request) } catch { asked.error = error }
        asked.done = true
    }
    return asked
}

private let message = Request.send(.init(clientId: "c1", slot: "s", text: "hi"))
private let photo = Request.send(.init(clientId: "c2", images: [.init(data: "x", mediaType: "image/jpeg")], slot: "s", text: ""))

/// Connected, quick to doubt, with a `request` on its way over a link that then goes busy.
private func busy(_ request: Request, giveUp: Duration) async -> (Rig, Session, Asked) {
    let r = rig()
    await connect(r)
    r.conn.probeWait = .milliseconds(50)
    r.conn.resumeWait = .milliseconds(50)
    r.conn.giveUpWait = giveUp
    let old = r.conn.current()!
    r.mac.hold()
    let asked = ask(old, request)
    #expect(await until { !r.mac.requests.isEmpty })
    return (r, old, asked)
}

@Suite("A link that is busy", .serialized)
struct BusyLinkTests {
    /// Its timer left running would give the next doubt only what was left of the first one's wait.
    @Test func anAnsweredDoubtDoesntCutTheNextOneShort() async {
        let r = rig()
        await connect(r)
        r.conn.probeWait = .milliseconds(50)
        r.conn.resumeWait = .milliseconds(50)
        r.conn.giveUpWait = .seconds(1)
        let session = r.conn.current()
        var stillUp = 0
        r.conn.onStillUp = { _ in stillUp += 1 }
        r.mac.o.answerDelay = .milliseconds(150)
        r.conn.resume()
        #expect(await until({ stillUp == 1 }))
        await sleep(500)
        r.mac.o.answerDelay = .zero
        r.mac.o.reachable = []
        r.mac.deafen()
        r.conn.resume()
        await sleep(600)
        #expect(r.conn.current() === session)
        #expect(!r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func whatIsOnItsWayOverTheOldLinkIsLetFinish() async {
        let (r, old, asked) = await busy(message, giveUp: .seconds(3))
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        await sleep(300)
        #expect(r.conn.current() === old)
        r.mac.release()
        #expect(await until { asked.done })
        #expect(asked.error == nil)
        await sleep(200)
        #expect(r.conn.current() === old)
        #expect(r.mac.openLinks == 1)
        #expect(!r.since.contains("connecting") && !r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func anOldLinkThatNeverAnswersIsLeftAfterTheWait() async {
        let (r, old, asked) = await busy(message, giveUp: .milliseconds(600))
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        await sleep(200)
        #expect(r.conn.current() === old)
        #expect(await until({ r.conn.current() != nil && r.conn.current() !== old }, tries: 600))
        #expect(await until { asked.done })
        #expect(asked.error as? LinkError != nil)
        #expect(!r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func whatOnlyReadsIsNotWaitedFor() async {
        let (r, old, _) = await busy(.listWaiting, giveUp: .seconds(5))
        r.conn.resume()
        #expect(await until({ r.conn.current() != nil && r.conn.current() !== old }, tries: 300))
        r.conn.stop()
    }

    @Test func anUploadStillGoingOutIsNotCutUntilItStops() async {
        let (r, old, asked) = await busy(photo, giveUp: .milliseconds(300))
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        for _ in 1 ... 10 {
            await sleep(80)
            r.mac.progress()
        }
        #expect(r.conn.current() === old)
        #expect(!asked.done)
        #expect(await until({ r.conn.current() != nil && r.conn.current() !== old }, tries: 600))
        #expect(!r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func anUploadStillGoingOutPutsOffGivingUpWithNothingBesideIt() async {
        let (r, old, asked) = await busy(photo, giveUp: .milliseconds(300))
        r.mac.o.reachable = []
        r.conn.resume()
        for _ in 1 ... 12 {
            await sleep(80)
            r.mac.progress()
        }
        #expect(r.conn.current() === old)
        #expect(!r.since.contains("offline"))
        r.mac.release()
        #expect(await until { asked.done })
        #expect(asked.error == nil)
        await sleep(600)
        #expect(r.conn.current() === old)
        #expect(!r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func theOneBesideItGoingWhileItWaitsStillEndsInOfflineInTime() async {
        let (r, _, _) = await busy(message, giveUp: .milliseconds(400))
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        await sleep(100)
        r.mac.o.reachable = []
        r.mac.drop(1)
        #expect(await until({ r.conn.current() == nil }, tries: 600))
        #expect(await until { r.last?.kind == "offline" })
        r.conn.stop()
    }

    /// Nothing reads the link that got in beside the busy one, so a network that changed under it (or a trip to the background)
    /// is the only chance to notice it died.
    @Test(arguments: [true, false]) func theOneBesideItIsDialledAfreshWhenItMayHaveDied(networkChanged: Bool) async {
        let (r, old, asked) = await busy(message, giveUp: .seconds(3))
        r.conn.resume()
        #expect(await until { r.mac.opened.count == 2 })
        await sleep(200)
        if networkChanged { r.conn.networkChanged() } else { r.conn.resume() }
        #expect(await until { r.mac.opened.count == 3 })
        #expect(r.conn.current() === old)
        r.mac.release()
        #expect(await until { asked.done })
        #expect(asked.error == nil)
        await sleep(200)
        #expect(r.conn.current() === old)
        #expect(r.mac.openLinks == 1)
        #expect(r.mac.requests.filter { if case .send = $0 { true } else { false } }.count == 1)
        #expect(!r.since.contains("offline"))
        r.conn.stop()
    }

    @Test func aNetworkThatKeepsChangingDoesntPutTheSwitchOffForEver() async {
        let (r, old, asked) = await busy(message, giveUp: .milliseconds(600))
        r.conn.resume()
        for _ in 1 ... 12 {
            await sleep(150)
            r.conn.networkChanged()
        }
        #expect(r.conn.current() != nil && r.conn.current() !== old)
        #expect(await until { asked.done })
        #expect(!r.since.contains("offline"))
        #expect(r.mac.opened.count < 30)
        r.conn.stop()
    }
}
