// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One pull request in an opened stack.
public struct RemotePullRung: Codable, Sendable, Hashable {
    public var branch: String
    public var number: Int
    public var title: String
    public var tone: String
    public var url: String?
    /// "2 threads waiting on you", when that isn't already its word.
    public var waiting: String?
    public var word: String

    public init(branch: String, number: Int, title: String, tone: String, url: String? = nil, waiting: String? = nil, word: String) {
        self.branch = branch
        self.number = number
        self.title = title
        self.tone = tone
        self.url = url
        self.waiting = waiting
        self.word = word
    }

    enum CodingKeys: String, CodingKey {
        case branch
        case number
        case title
        case tone
        case url
        case waiting
        case word
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        branch = try c.decode(String.self, forKey: .branch)
        number = try c.decode(Int.self, forKey: .number)
        title = try c.decode(String.self, forKey: .title)
        tone = try c.decode(String.self, forKey: .tone)
        url = try c.decodeIfPresent(String.self, forKey: .url)
        waiting = try c.decodeIfPresent(String.self, forKey: .waiting)
        word = try c.decode(String.self, forKey: .word)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(branch, forKey: .branch)
        try c.encode(number, forKey: .number)
        try c.encode(title, forKey: .title)
        try c.encode(tone, forKey: .tone)
        try c.encodeIfPresent(url, forKey: .url)
        try c.encodeIfPresent(waiting, forKey: .waiting)
        try c.encode(word, forKey: .word)
    }
}
