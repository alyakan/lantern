// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// One of a chat's project's dashboards (`.lantern/dashboards/`), as the phone shows it to be trusted: what each form runs, whole.
public struct RemoteDashboard: Codable, Sendable, Hashable {
    public var commands: [RemoteDashboardCommand]
    /// The file's name in `.lantern/dashboards/`.
    public var file: String
    /// SHA-256 of the bytes read: Request::DashboardTrust sends it back, and the Mac trusts only those bytes.
    public var hash: String
    /// What is wrong with a file that can't be used (then it can't be trusted either).
    public var problems: [String]
    public var title: String?
    public var trusted: Bool

    public init(commands: [RemoteDashboardCommand], file: String, hash: String, problems: [String], title: String? = nil, trusted: Bool) {
        self.commands = commands
        self.file = file
        self.hash = hash
        self.problems = problems
        self.title = title
        self.trusted = trusted
    }

    enum CodingKeys: String, CodingKey {
        case commands
        case file
        case hash
        case problems
        case title
        case trusted
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        commands = try c.decode([RemoteDashboardCommand].self, forKey: .commands)
        file = try c.decode(String.self, forKey: .file)
        hash = try c.decode(String.self, forKey: .hash)
        problems = try c.decode([String].self, forKey: .problems)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        trusted = try c.decode(Bool.self, forKey: .trusted)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(commands, forKey: .commands)
        try c.encode(file, forKey: .file)
        try c.encode(hash, forKey: .hash)
        try c.encode(problems, forKey: .problems)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encode(trusted, forKey: .trusted)
    }
}
