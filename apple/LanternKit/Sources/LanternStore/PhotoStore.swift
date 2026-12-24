import Foundation
import ImageIO
import LanternSync

/// Where the pictures of the messages this phone sent are kept (see SentPhotos).
nonisolated public protocol PhotoStore: Sendable {
    /// What is kept. Nil when it is there but can't be read now (the phone hasn't been unlocked since it started).
    func load() async -> [SentPhotos]?
    /// Keeps one message's pictures, under the file names its record gives them (nil: that file is kept already): the messages
    /// whose pictures went to make room (their client ids), or nil when these couldn't be kept.
    func keep(_ record: SentPhotos, pictures: [Data?]) async -> [String]?
    /// Writes down what was learned of messages already kept.
    func learn(_ records: [SentPhotos]) async
    /// Lets go of one message's pictures.
    func drop(_ clientId: String) async
    /// Lets go of it all (the phone was unpaired: it was another Mac's).
    func forget() async
    /// Where a kept file is now.
    nonisolated func uri(_ file: String) -> String
}

/// Keeps nothing.
nonisolated public struct NoPhotos: PhotoStore {
    public init() {}
    public func load() async -> [SentPhotos]? { [] }
    public func keep(_: SentPhotos, pictures _: [Data?]) async -> [String]? { nil }
    public func learn(_: [SentPhotos]) async {}
    public func drop(_: String) async {}
    public func forget() async {}
    public nonisolated func uri(_ file: String) -> String { file }
}

/// The pictures as small copies in a folder of the app's own, left out of backups, with a list of which message each is of. A
/// message's pictures are let go together.
public actor FilePhotoStore: PhotoStore {
    /// Where the app keeps them.
    public nonisolated static var appURL: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.appendingPathComponent("SentPhotos", isDirectory: true)
    }

    private nonisolated static let listName = "sent.json"
    /// The longest side of a copy, and how hard it is squeezed: enough to look at full screen.
    private nonisolated static let longEdge = 1280
    private nonisolated static let quality = 0.7

    private nonisolated let folder: URL
    /// The most the pictures may take together, in bytes.
    private let limit: Int
    /// What is kept, once read.
    private var index: [SentPhotos]?

    public init(folder: URL, limit: Int = 40_000_000) {
        self.folder = folder
        self.limit = limit
    }

    public nonisolated func uri(_ file: String) -> String { folder.appendingPathComponent(file).absoluteString }

    public func load() async -> [SentPhotos]? { read() }

    public func keep(_ record: SentPhotos, pictures: [Data?]) async -> [String]? {
        guard var records = read(), record.files.count == pictures.count, Self.says(record), record.files.allSatisfy(Self.plain) else { return nil }
        // Those written now: the ones to take back should it fail.
        let new = zip(record.files, pictures).compactMap { name, picture in picture.map { (name: name, data: $0) } }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            leaveOutOfBackups(folder)
            for (name, picture) in new {
                // Bytes that don't read as a picture would show as a blank square.
                guard let copy = Self.small(picture) else {
                    remove(new.map(\.name))
                    return nil
                }
                try write(copy, to: name)
            }
        } catch {
            remove(new.map(\.name))
            return nil
        }
        let replaced = records.first { $0.clientId == record.clientId }?.files ?? []
        records.removeAll { $0.clientId == record.clientId }
        records.append(record)
        // Oldest out, a whole message at a time; the one just sent stays.
        var sizes = records.map { size($0.files) }
        var gone: [SentPhotos] = []
        while sizes.reduce(0, +) > limit, records.count > 1, let oldest = records.indices.dropLast().min(by: { records[$0].sentAt < records[$1].sentAt }) {
            gone.append(records.remove(at: oldest))
            sizes.remove(at: oldest)
        }
        guard save(records) else {
            remove(new.map(\.name))
            return nil
        }
        remove(replaced.filter { !record.files.contains($0) } + gone.flatMap(\.files))
        return gone.map(\.clientId)
    }

    public func learn(_ learned: [SentPhotos]) async {
        guard var records = read() else { return }
        var changed = false
        for record in learned {
            guard let i = records.firstIndex(where: { $0.clientId == record.clientId }) else { continue }
            let kept = records[i]
            records[i] = record
            // Which files there are, and of what, is `keep`'s to say.
            (records[i].files, records[i].places, records[i].gone) = (kept.files, kept.places, kept.gone)
            changed = true
        }
        if changed { _ = save(records) }
    }

    public func drop(_ clientId: String) async {
        guard var records = read(), let i = records.firstIndex(where: { $0.clientId == clientId }) else { return }
        let gone = records.remove(at: i)
        if save(records) { remove(gone.files) }
    }

    public func forget() async {
        try? FileManager.default.removeItem(at: folder)
        index = []
    }

    // MARK: Files

    private func read() -> [SentPhotos]? {
        if let index { return index }
        let list = folder.appendingPathComponent(Self.listName)
        guard FileManager.default.fileExists(atPath: list.path) else {
            index = []
            return []
        }
        // There but not readable: nothing is written over it, and it is read again at the next chance.
        guard let data = try? Data(contentsOf: list) else { return nil }
        guard let records = try? JSONDecoder().decode([SentPhotos].self, from: data) else {
            // Pictures no message can be found for.
            try? FileManager.default.removeItem(at: folder)
            index = []
            return []
        }
        let whole = records.filter { r in
            Self.says(r) && r.files.allSatisfy { Self.plain($0) && FileManager.default.fileExists(atPath: folder.appendingPathComponent($0).path) }
        }
        // What the list doesn't name is left over from a write that was cut short.
        let named = Set(whole.flatMap(\.files))
        let there = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        remove(there.filter { $0 != Self.listName && !named.contains($0) })
        index = whole
        return whole
    }

    /// Whether a record says anything: pictures, or that some are gone.
    private nonisolated static func says(_ r: SentPhotos) -> Bool {
        (!r.files.isEmpty || r.gone?.isEmpty == false) && (r.places.map { $0.count == r.files.count } ?? true)
    }

    /// A file of this folder's own, not a way to another.
    private nonisolated static func plain(_ name: String) -> Bool {
        !name.isEmpty && name != listName && !name.hasPrefix(".") && !name.contains("/")
    }

    private func save(_ records: [SentPhotos]) -> Bool {
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            leaveOutOfBackups(folder)
            try write(JSONEncoder().encode(records), to: Self.listName)
        } catch {
            return false
        }
        index = records
        return true
    }

    /// Whole or not at all, and readable once the phone was first unlocked after starting.
    private func write(_ data: Data, to name: String) throws {
        let url = folder.appendingPathComponent(name)
        #if os(iOS)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
            try data.write(to: url, options: [.atomic])
        #endif
        leaveOutOfBackups(url)
    }

    private func leaveOutOfBackups(_ url: URL) {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var url = url
        try? url.setResourceValues(values)
    }

    private func remove(_ names: [String]) {
        for name in names where Self.plain(name) { try? FileManager.default.removeItem(at: folder.appendingPathComponent(name)) }
    }

    private func size(_ names: [String]) -> Int {
        names.reduce(0) { $0 + ((try? FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent($1).path)[.size] as? Int) ?? 0) }
    }

    /// A smaller copy, with nothing the camera wrote beside the picture; nil when the bytes don't read as one.
    private nonisolated static func small(_ data: Data) -> Data? {
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                       kCGImageSourceThumbnailMaxPixelSize: longEdge] as CFDictionary
        let out = NSMutableData()
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options),
              let destination = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? out as Data : nil
    }
}
