#if DEBUG
import Foundation
import Network

/// The listener Lantern connects to. It speaks one JSON object per line, and answers nothing until the Mac has proved it holds the
/// token: on connect it says hello with a fresh nonce, and the first line back must be `{"auth": HMAC-SHA256(token, nonce)}`.
/// A wrong proof closes the connection; five wrong proofs in a run and it answers no one until the app restarts.
final class TweakServer: @unchecked Sendable {
    struct AppInfo: Sendable {
        let id: String
        let name: String
    }

    static let lineMax = 16 * 1024
    static let failuresMax = 5
    static let connectionsMax = 4
    static let serviceType = "_lantern-tweaks._tcp"

    private let store: TweakStore
    private let token: String
    private let app: AppInfo
    private let loopbackOnly: Bool
    private let advertise: Bool
    private let writeDiscovery: Bool
    private let queue = DispatchQueue(label: "lantern.tweaks.server")
    private let lock = NSLock()
    private var listener: NWListener?
    private var connections: [ObjectIdentifier: NWConnection] = [:]
    private var failures = 0
    private var discoveryFile: URL?

    /// `loopbackOnly`: only this machine can connect (the Simulator, where the Mac is the same machine). `advertise`: publish a
    /// Bonjour service so a Mac on the same network can find the port (a device). `writeDiscovery`: leave the port and token in a
    /// file only the user can read, for the Mac on the same machine to pick up.
    init(store: TweakStore, token: String, app: AppInfo, loopbackOnly: Bool, advertise: Bool, writeDiscovery: Bool) {
        self.store = store
        self.token = token
        self.app = app
        self.loopbackOnly = loopbackOnly
        self.advertise = advertise
        self.writeDiscovery = writeDiscovery
    }

    private var locked: Bool { lock.withLock { failures >= Self.failuresMax } }

    /// Starts listening and says the port.
    func start() async throws -> UInt16 {
        let parameters = NWParameters.tcp
        if loopbackOnly { parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any) }
        let listener = try NWListener(using: parameters)
        if advertise {
            // The service says which app it is and nothing else: never the token.
            listener.service = NWListener.Service(type: Self.serviceType, txtRecord: NWTXTRecord(["app": app.id, "v": "1"]))
        }
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        let port: UInt16 = try await withCheckedThrowingContinuation { done in
            let once = Once()
            listener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if once.take() { done.resume(returning: listener.port?.rawValue ?? 0) }
                case .failed(let error), .waiting(let error):
                    // `waiting` is a listener that can't start for now (no network permission, no interface): say so rather than hang.
                    if once.take() { listener.cancel(); done.resume(throwing: error) }
                case .cancelled:
                    if once.take() { done.resume(throwing: CancellationError()) }
                default: break
                }
            }
            listener.start(queue: queue)
        }
        lock.withLock { self.listener = listener }
        if writeDiscovery { writeDiscoveryFile(port: port) }
        return port
    }

    func stop() {
        let (listener, open, file) = lock.withLock { () -> (NWListener?, [NWConnection], URL?) in
            defer { self.listener = nil; self.connections = [:]; self.discoveryFile = nil }
            return (self.listener, Array(self.connections.values), self.discoveryFile)
        }
        listener?.cancel()
        open.forEach { $0.cancel() }
        if let file { try? FileManager.default.removeItem(at: file) }
    }

    // MARK: Connections

    private func accept(_ connection: NWConnection) {
        let admitted = lock.withLock { () -> Bool in
            guard failures < Self.failuresMax, connections.count < Self.connectionsMax else { return false }
            connections[ObjectIdentifier(connection)] = connection
            return true
        }
        guard admitted else { connection.cancel(); return }
        connection.start(queue: queue)
        let (lines, feed) = AsyncStream<Data>.makeStream()
        let buffer = Buffer()
        pump(connection, buffer: buffer, feed: feed)
        Task { [weak self] in
            await self?.serve(connection, lines: lines)
            connection.cancel()
            self?.lock.withLock { _ = self?.connections.removeValue(forKey: ObjectIdentifier(connection)) }
        }
    }

    private final class Buffer: @unchecked Sendable { var data = Data() }

    /// Reads from the connection and hands over whole lines, one at a time. A line past `lineMax`, or an end of the stream, finishes it.
    private func pump(_ connection: NWConnection, buffer: Buffer, feed: AsyncStream<Data>.Continuation) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, finished, error in
            guard let self else { feed.finish(); return }
            if let data { buffer.data.append(data) }
            while let end = buffer.data.firstIndex(of: 0x0A) {
                let line = Data(buffer.data[buffer.data.startIndex..<end])
                buffer.data = Data(buffer.data[buffer.data.index(after: end)...])
                if line.count > Self.lineMax { feed.finish(); return }
                feed.yield(line)
            }
            if buffer.data.count > Self.lineMax || finished || error != nil { feed.finish(); return }
            self.pump(connection, buffer: buffer, feed: feed)
        }
    }

    private func serve(_ connection: NWConnection, lines: AsyncStream<Data>) async {
        let nonce = TweakAuth.newNonce()
        send(connection, TweakWire.encode(["hello": "lantern-tweaks", "v": 1, "app": app.id, "name": app.name, "nonce": TweakAuth.hex(nonce)]))
        var signedIn = false
        for await line in lines {
            if !signedIn {
                struct Auth: Decodable { let auth: String }
                if !locked, let auth = try? JSONDecoder().decode(Auth.self, from: line), TweakAuth.verify(code: auth.auth, token: token, nonce: nonce) {
                    signedIn = true
                    send(connection, TweakWire.encode(["ok": true]))
                    continue
                }
                lock.withLock { failures += 1 }
                return
            }
            let reply = await MainActor.run { [store] in TweakWire.reply(to: line, store: store) }
            send(connection, reply)
        }
    }

    private func send(_ connection: NWConnection, _ data: Data) {
        connection.send(content: data + Data("\n".utf8), completion: .contentProcessed { _ in })
    }

    // MARK: Telling a Mac on the same machine

    private func writeDiscoveryFile(port: UInt16) {
        guard let folder = Self.discoveryFolder() else { return }
        let fileName = app.id.map { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" ? String($0) : "_" }.joined()
        let file = folder.appendingPathComponent("\(fileName).json")
        let body: [String: Any] = ["app": app.id, "name": app.name, "port": Int(port), "token": token, "pid": Int(ProcessInfo.processInfo.processIdentifier)]
        guard let data = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]) else { return }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try data.write(to: file, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
            lock.withLock { discoveryFile = file }
        } catch {
            // Without the file Lantern can't find this app; say so once, where a developer looks.
            print("Lantern tweaks: couldn't write \(file.path): \(error.localizedDescription)")
        }
    }

    /// Where a Mac's Lantern looks for the apps running on its Simulator: the Mac user's own folder (the Simulator can reach it).
    static func discoveryFolder() -> URL? {
        guard let home = ProcessInfo.processInfo.environment["SIMULATOR_HOST_HOME"], home.hasPrefix("/") else { return nil }
        return URL(fileURLWithPath: home).appendingPathComponent("Library/Application Support/Lantern Tweaks", isDirectory: true)
    }
}

/// What an app starts: the server, with a token, in the right mode for where it runs.
@MainActor
final class TweakHost {
    static let shared = TweakHost()
    private var server: TweakServer?
    private(set) var port: UInt16?
    private(set) var token: String?

    func start() {
        guard server == nil else { return }
        let bundle = Bundle.main
        let id = bundle.bundleIdentifier ?? "app"
        let name = (bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? (bundle.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? id
        let given = ProcessInfo.processInfo.environment["LANTERN_TWEAKS_TOKEN"].flatMap { $0.count >= 16 ? $0 : nil }
        let token = given ?? TweakAuth.newToken()
        #if targetEnvironment(simulator)
            let onSimulator = true
        #else
            let onSimulator = false
        #endif
        let server = TweakServer(store: .shared, token: token, app: .init(id: id, name: name), loopbackOnly: onSimulator, advertise: !onSimulator, writeDiscovery: onSimulator)
        self.server = server
        self.token = token
        Task {
            do {
                port = try await server.start()
                if !onSimulator { print("Lantern tweaks are on (port \(port ?? 0)). Pairing token: \(token)") }
            } catch {
                self.server = nil
                self.token = nil
                print("Lantern tweaks couldn't start: \(error.localizedDescription)")
            }
        }
    }
}
#endif
