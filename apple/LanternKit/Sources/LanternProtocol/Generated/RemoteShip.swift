// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A project's release, as the phone's Ship card shows it (the Mac's own card is ship/service.rs `Card`; a phone gets less of it: no
/// commit ids, no commands' output, no install or roll back). Every text in it comes from the repository or a script, so the phone
/// shows it as plain words.
public struct RemoteShip: Codable, Sendable, Hashable {
    /// Another release holds the lock, in words: why nothing can be started now.
    public var busy: String?
    public var changes: [RemoteShipChange]
    /// The Mac draft's state: "none", "building", "ready" or "failed", and a line for it.
    public var draft: String
    public var draftNote: String
    /// The project, as Request::Projects names it.
    public var folder: String
    /// The version this Mac is running, and whether it is a build made from source (which says nothing about what is shipped).
    public var installed: String
    public var installedDev: Bool
    public var moreChanges: Bool
    /// What the changes need: "none", "mac", "phone" or "both".
    public var needs: String
    public var nextBuild: Int?
    public var nextVersion: String?
    /// A line for the person when there is nothing to start: the recipe's problem, or that it has to be trusted on the Mac.
    public var note: String?
    /// What the phone may start now: the ships and the publish. Never an install or a roll back.
    public var offers: [RemoteShipOffer]
    public var problems: [String]
    /// The version people get from the updater now.
    public var published: String?
    /// Which release the Mac would pick ("both", "mac" or "phone").
    public var recommended: String?
    public var run: RemoteShipRun?
    /// "none" (no recipe here), "untrusted" (the recipe has not been trusted: only the Mac does that), "ready", "running" or
    /// "finished" (a run is over and its card is not dismissed).
    public var state: String
    public var title: String

    public init(busy: String? = nil, changes: [RemoteShipChange], draft: String, draftNote: String, folder: String, installed: String, installedDev: Bool, moreChanges: Bool, needs: String, nextBuild: Int? = nil, nextVersion: String? = nil, note: String? = nil, offers: [RemoteShipOffer], problems: [String], published: String? = nil, recommended: String? = nil, run: RemoteShipRun? = nil, state: String, title: String) {
        self.busy = busy
        self.changes = changes
        self.draft = draft
        self.draftNote = draftNote
        self.folder = folder
        self.installed = installed
        self.installedDev = installedDev
        self.moreChanges = moreChanges
        self.needs = needs
        self.nextBuild = nextBuild
        self.nextVersion = nextVersion
        self.note = note
        self.offers = offers
        self.problems = problems
        self.published = published
        self.recommended = recommended
        self.run = run
        self.state = state
        self.title = title
    }

    enum CodingKeys: String, CodingKey {
        case busy
        case changes
        case draft
        case draftNote = "draft_note"
        case folder
        case installed
        case installedDev = "installed_dev"
        case moreChanges = "more_changes"
        case needs
        case nextBuild = "next_build"
        case nextVersion = "next_version"
        case note
        case offers
        case problems
        case published
        case recommended
        case run
        case state
        case title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        busy = try c.decodeIfPresent(String.self, forKey: .busy)
        changes = try c.decode([RemoteShipChange].self, forKey: .changes)
        draft = try c.decode(String.self, forKey: .draft)
        draftNote = try c.decode(String.self, forKey: .draftNote)
        folder = try c.decode(String.self, forKey: .folder)
        installed = try c.decode(String.self, forKey: .installed)
        installedDev = try c.decode(Bool.self, forKey: .installedDev)
        moreChanges = try c.decode(Bool.self, forKey: .moreChanges)
        needs = try c.decode(String.self, forKey: .needs)
        nextBuild = try c.decodeIfPresent(Int.self, forKey: .nextBuild)
        nextVersion = try c.decodeIfPresent(String.self, forKey: .nextVersion)
        note = try c.decodeIfPresent(String.self, forKey: .note)
        offers = try c.decode([RemoteShipOffer].self, forKey: .offers)
        problems = try c.decode([String].self, forKey: .problems)
        published = try c.decodeIfPresent(String.self, forKey: .published)
        recommended = try c.decodeIfPresent(String.self, forKey: .recommended)
        run = try c.decodeIfPresent(RemoteShipRun.self, forKey: .run)
        state = try c.decode(String.self, forKey: .state)
        title = try c.decode(String.self, forKey: .title)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(busy, forKey: .busy)
        try c.encode(changes, forKey: .changes)
        try c.encode(draft, forKey: .draft)
        try c.encode(draftNote, forKey: .draftNote)
        try c.encode(folder, forKey: .folder)
        try c.encode(installed, forKey: .installed)
        try c.encode(installedDev, forKey: .installedDev)
        try c.encode(moreChanges, forKey: .moreChanges)
        try c.encode(needs, forKey: .needs)
        try c.encodeIfPresent(nextBuild, forKey: .nextBuild)
        try c.encodeIfPresent(nextVersion, forKey: .nextVersion)
        try c.encodeIfPresent(note, forKey: .note)
        try c.encode(offers, forKey: .offers)
        try c.encode(problems, forKey: .problems)
        try c.encodeIfPresent(published, forKey: .published)
        try c.encodeIfPresent(recommended, forKey: .recommended)
        try c.encodeIfPresent(run, forKey: .run)
        try c.encode(state, forKey: .state)
        try c.encode(title, forKey: .title)
    }
}
