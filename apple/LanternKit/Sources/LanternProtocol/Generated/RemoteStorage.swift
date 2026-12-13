// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// The Mac's disk, and what a phone may clear from it (the answer to Request::Storage).
public struct RemoteStorage: Codable, Sendable, Hashable {
    /// A clear is running (the Storage tab's or a phone's).
    public var deleting: Bool
    public var freeBytes: Int?
    /// The biggest items that are safe to clear.
    public var items: [RemoteStorageItem]
    /// How many more safe items there are than are listed (the Storage tab on the Mac has them).
    public var more: Int
    /// Where a scan has got to, while one runs.
    public var progress: String
    public var report: RemoteStorageReport?
    /// When the last scan finished (ms since 1970); None before the first.
    public var scannedAt: Int?
    public var scanning: Bool
    public var totalBytes: Int?

    public init(deleting: Bool, freeBytes: Int? = nil, items: [RemoteStorageItem], more: Int, progress: String, report: RemoteStorageReport? = nil, scannedAt: Int? = nil, scanning: Bool, totalBytes: Int? = nil) {
        self.deleting = deleting
        self.freeBytes = freeBytes
        self.items = items
        self.more = more
        self.progress = progress
        self.report = report
        self.scannedAt = scannedAt
        self.scanning = scanning
        self.totalBytes = totalBytes
    }

    enum CodingKeys: String, CodingKey {
        case deleting
        case freeBytes = "free_bytes"
        case items
        case more
        case progress
        case report
        case scannedAt = "scanned_at"
        case scanning
        case totalBytes = "total_bytes"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        deleting = try c.decode(Bool.self, forKey: .deleting)
        freeBytes = try c.decodeIfPresent(Int.self, forKey: .freeBytes)
        items = try c.decode([RemoteStorageItem].self, forKey: .items)
        more = try c.decode(Int.self, forKey: .more)
        progress = try c.decode(String.self, forKey: .progress)
        report = try c.decodeIfPresent(RemoteStorageReport.self, forKey: .report)
        scannedAt = try c.decodeIfPresent(Int.self, forKey: .scannedAt)
        scanning = try c.decode(Bool.self, forKey: .scanning)
        totalBytes = try c.decodeIfPresent(Int.self, forKey: .totalBytes)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(deleting, forKey: .deleting)
        try c.encodeIfPresent(freeBytes, forKey: .freeBytes)
        try c.encode(items, forKey: .items)
        try c.encode(more, forKey: .more)
        try c.encode(progress, forKey: .progress)
        try c.encodeIfPresent(report, forKey: .report)
        try c.encodeIfPresent(scannedAt, forKey: .scannedAt)
        try c.encode(scanning, forKey: .scanning)
        try c.encodeIfPresent(totalBytes, forKey: .totalBytes)
    }
}
