import Foundation
import LanternLink
import LanternProtocol

/// Where the pictures beside a page come from (see Sync.pictureSource): pieces of one, by its path from the artifacts folder, for
/// a phone that shows it at most `width` pixels across.
public struct PagePictureSource {
    public var piece: (_ name: String, _ from: Int, _ version: String?, _ width: Int) async throws -> RemoteArtifactPicture

    public init(piece: @escaping (_ name: String, _ from: Int, _ version: String?, _ width: Int) async throws -> RemoteArtifactPicture) {
        self.piece = piece
    }
}

/// What a picture's bytes are given to as they come: the web view's request for it. `begin` once, before the first of them.
public protocol PagePictureSink: AnyObject {
    func begin(type: String, length: Int)
    func take(_ data: Data)
    func end()
    func fail()
}

/// The pictures a page asks for, brought from the Mac a few at a time in the order asked, each a piece at a time and handed on
/// as it comes: nothing is held whole. A dropped connection is waited out and carried on from where it was. A picture stopped
/// (the page was left) says nothing more.
public final class PagePictures {
    /// How many are on their way at once: fewer than the Mac takes (PICTURES_AT_ONCE), so none is turned away.
    public static let atOnce = 3
    private static let types: Set<String> = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]

    private struct Wanted {
        let id: ObjectIdentifier
        let name: String
        let width: Int
        let sink: any PagePictureSink
    }

    private let source: PagePictureSource
    private let wait: () async throws -> Void
    private var waiting: [Wanted] = []
    private var coming: [ObjectIdentifier: Task<Void, Never>] = [:]

    public init(source: PagePictureSource, wait: @escaping () async throws -> Void = { try await Task.sleep(for: .seconds(2)) }) {
        self.source = source
        self.wait = wait
    }

    public func load(_ name: String, width: Int, id: ObjectIdentifier, into sink: any PagePictureSink) {
        waiting.append(Wanted(id: id, name: name, width: width, sink: sink))
        next()
    }

    public func stop(_ id: ObjectIdentifier) {
        waiting.removeAll { $0.id == id }
        guard let task = coming.removeValue(forKey: id) else { return }
        task.cancel()
        next()
    }

    public func stopAll() {
        waiting = []
        for task in coming.values { task.cancel() }
        coming = [:]
    }

    private func next() {
        while coming.count < Self.atOnce, !waiting.isEmpty {
            let wanted = waiting.removeFirst()
            coming[wanted.id] = Task { [weak self] in
                guard let self else { return }
                await self.bring(wanted)
                // A stopped one has given up its place already.
                guard !Task.isCancelled else { return }
                self.coming[wanted.id] = nil
                self.next()
            }
        }
    }

    private func bring(_ wanted: Wanted) async {
        var from = 0
        var version: String?
        while !Task.isCancelled {
            do {
                let piece = try await source.piece(wanted.name, from, version, wanted.width)
                guard !Task.isCancelled else { return }
                // A picture already partly shown can't become another one.
                guard version == nil || piece.version == version, Self.types.contains(piece.mediaType), let data = Data(base64Encoded: piece.data),
                      piece.next == from + data.count, piece.next <= piece.total, !data.isEmpty || piece.next == piece.total
                else { return wanted.sink.fail() }
                if version == nil { wanted.sink.begin(type: piece.mediaType, length: piece.total) }
                if !data.isEmpty { wanted.sink.take(data) }
                (from, version) = (piece.next, piece.version)
                if from == piece.total { return wanted.sink.end() }
            } catch {
                guard !Task.isCancelled else { return }
                guard Self.passes(error) else { return wanted.sink.fail() }
                // Stopped while it waits, it says nothing: its request must not be touched again. The loop ends it.
                try? await wait()
            }
        }
    }

    /// Whether asking again may well go: the connection went, or the Mac was busy.
    private static func passes(_ error: any Error) -> Bool {
        switch error {
        case is TransportError: true
        case let e as LinkError:
            switch e {
            case .noReply, .linkLost, .unreachable, .noAnswer: true
            case let .mac(said): said == "Your Mac is still reading. Try again."
            default: false
            }
        default: false
        }
    }
}
