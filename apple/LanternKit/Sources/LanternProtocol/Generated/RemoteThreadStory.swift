// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A thread's story, for the header over its conversation and for its Ready to merge sheet (Request::ThreadStory): what it is for,
/// when it started and on what, how far its checklist has got, what it reported of its tests, what its branch changes against its
/// base, the newest pictures it made, and, once its branch is proposed for merging, the proposal. Everything a thread wrote
/// (the goal, the steps, a verdict) is cut to a line or two and has no control characters.
public struct RemoteThreadStory: Codable, Sendable, Hashable {
    public var added: Int?
    /// What its branch is compared with.
    public var base: String?
    public var branch: String?
    /// Its branch against its base, and its loose work: None when git couldn't say.
    public var filesChanged: Int?
    /// The first line of its brief.
    public var goal: String
    /// The newest pictures it made and mentioned, inside its worktree or its scratchpad: newest first, at most six.
    public var images: [RemoteThreadImage]
    public var merge: RemoteThreadMerge?
    public var model: String?
    public var name: String
    public var removed: Int?
    public var slot: String
    /// When it started (ms since the epoch), when that is known.
    public var startedMs: Int?
    public var steps: [RemoteTodo]
    /// The latest run of each test framework it reported, oldest framework first.
    public var tests: [RemoteThreadTests]
    /// The thread's lasting id: `slot` is given to another thread once this one is closed and Lantern restarted. Sent back with
    /// CloseCheck and Close, so what is closed is the thread that was shown. None from an older Mac.
    public var thread: String?
    /// Once its branch is merged: how many bytes removing its worktree (with its build folders) and branch frees.
    public var tidyBytes: Int?

    public init(added: Int? = nil, base: String? = nil, branch: String? = nil, filesChanged: Int? = nil, goal: String, images: [RemoteThreadImage], merge: RemoteThreadMerge? = nil, model: String? = nil, name: String, removed: Int? = nil, slot: String, startedMs: Int? = nil, steps: [RemoteTodo], tests: [RemoteThreadTests], thread: String? = nil, tidyBytes: Int? = nil) {
        self.added = added
        self.base = base
        self.branch = branch
        self.filesChanged = filesChanged
        self.goal = goal
        self.images = images
        self.merge = merge
        self.model = model
        self.name = name
        self.removed = removed
        self.slot = slot
        self.startedMs = startedMs
        self.steps = steps
        self.tests = tests
        self.thread = thread
        self.tidyBytes = tidyBytes
    }

    enum CodingKeys: String, CodingKey {
        case added
        case base
        case branch
        case filesChanged = "files_changed"
        case goal
        case images
        case merge
        case model
        case name
        case removed
        case slot
        case startedMs = "started_ms"
        case steps
        case tests
        case thread
        case tidyBytes = "tidy_bytes"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        added = try c.decodeIfPresent(Int.self, forKey: .added)
        base = try c.decodeIfPresent(String.self, forKey: .base)
        branch = try c.decodeIfPresent(String.self, forKey: .branch)
        filesChanged = try c.decodeIfPresent(Int.self, forKey: .filesChanged)
        goal = try c.decode(String.self, forKey: .goal)
        images = try c.decode([RemoteThreadImage].self, forKey: .images)
        merge = try c.decodeIfPresent(RemoteThreadMerge.self, forKey: .merge)
        model = try c.decodeIfPresent(String.self, forKey: .model)
        name = try c.decode(String.self, forKey: .name)
        removed = try c.decodeIfPresent(Int.self, forKey: .removed)
        slot = try c.decode(String.self, forKey: .slot)
        startedMs = try c.decodeIfPresent(Int.self, forKey: .startedMs)
        steps = try c.decode([RemoteTodo].self, forKey: .steps)
        tests = try c.decode([RemoteThreadTests].self, forKey: .tests)
        thread = try c.decodeIfPresent(String.self, forKey: .thread)
        tidyBytes = try c.decodeIfPresent(Int.self, forKey: .tidyBytes)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(added, forKey: .added)
        try c.encodeIfPresent(base, forKey: .base)
        try c.encodeIfPresent(branch, forKey: .branch)
        try c.encodeIfPresent(filesChanged, forKey: .filesChanged)
        try c.encode(goal, forKey: .goal)
        try c.encode(images, forKey: .images)
        try c.encodeIfPresent(merge, forKey: .merge)
        try c.encodeIfPresent(model, forKey: .model)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(removed, forKey: .removed)
        try c.encode(slot, forKey: .slot)
        try c.encodeIfPresent(startedMs, forKey: .startedMs)
        try c.encode(steps, forKey: .steps)
        try c.encode(tests, forKey: .tests)
        try c.encodeIfPresent(thread, forKey: .thread)
        try c.encodeIfPresent(tidyBytes, forKey: .tidyBytes)
    }
}
