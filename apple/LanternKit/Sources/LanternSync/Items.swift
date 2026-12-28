import LanternProtocol

public struct FileEdit: Equatable, Hashable, Sendable, Codable {
    public var path: String
    public var created: Bool
    public var added: Int
    public var removed: Int

    public init(path: String, created: Bool, added: Int, removed: Int) {
        self.path = path
        self.created = created
        self.added = added
        self.removed = removed
    }
}

public struct StepTests: Equatable, Hashable, Sendable, Codable {
    public var passed: Int
    public var failed: Int
    public var skipped: Int

    public init(passed: Int, failed: Int, skipped: Int) {
        self.passed = passed
        self.failed = failed
        self.skipped = skipped
    }
}

public struct UserItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var text: String
    public var at: Int?
    public var sentBy: String?
    public var sending = false
    public var failed: String?
    /// Written while the Mac couldn't be reached: it goes once the Mac is back.
    public var held = false
    /// It waited, and the Mac came back as another run: not sent, and not to be sent again from here.
    public var stale = false
    /// How many photos went with it.
    public var images = 0
    /// The Mac's name for a message with photos, to ask it for them by (nil: an older Mac, or one not told of yet).
    public var record: String?
    /// Where this phone has them, when it sent them or has fetched them (else it is only the count).
    public var thumbs: [String] = []
    /// With only some of them here: which of the message's pictures each of `thumbs` is (nil: all of them, in order).
    public var places: [Int]?
    /// Those the Mac answered it no longer has.
    public var gone: [Int]?
    /// The first message of a chat this phone started: the Mac's copy carries no client id, and takes its place all the same.
    public var opening = false

    public init(id: String, text: String, at: Int?, sentBy: String?) {
        self.id = id
        self.text = text
        self.at = at
        self.sentBy = sentBy
    }
}

public struct AssistantItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var text: String
    public var streaming: Bool
    /// The card Claude wrote for it, in a chat whose highlights page was opened: the reply's words are all in `text`.
    public var highlights: Highlights?
    /// Its stretches of words and widgets, for a reply with a widget in it: see replySegments. `text` has the whole reply in
    /// words.
    public var parts: [ReplyPart]?
    /// When the whole reply was said, in ms: the Mac's. None for one still being written, or where the Mac doesn't know.
    public var at: Int?

    public init(id: String, text: String, streaming: Bool, highlights: Highlights? = nil, parts: [ReplyPart]? = nil, at: Int? = nil) {
        self.id = id
        self.text = text
        self.streaming = streaming
        self.highlights = highlights
        self.parts = parts
        self.at = at
    }
}

public struct StepItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var name: String
    public var summary: String
    public var done = false
    public var isError = false
    /// Turned away (declined, blocked by a permission or a hook, refused by the tool's own guard): not a failure of the work.
    public var blocked = false
    public var edits: [FileEdit] = []
    public var tests: StepTests?

    public init(id: String, name: String = "", summary: String = "") {
        self.id = id
        self.name = name
        self.summary = summary
    }

    // A step saved before `blocked` existed has none: it was told as it was.
    enum CodingKeys: String, CodingKey { case id, name, summary, done, isError, blocked, edits, tests }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        summary = try c.decode(String.self, forKey: .summary)
        done = try c.decodeIfPresent(Bool.self, forKey: .done) ?? false
        isError = try c.decodeIfPresent(Bool.self, forKey: .isError) ?? false
        blocked = try c.decodeIfPresent(Bool.self, forKey: .blocked) ?? false
        edits = try c.decodeIfPresent([FileEdit].self, forKey: .edits) ?? []
        tests = try c.decodeIfPresent(StepTests.self, forKey: .tests)
    }
}

public enum PromptState: String, Equatable, Hashable, Sendable, Codable {
    case open, allowed, denied, withdrawn
}

public struct PromptItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var toolName: String
    public var input: JSONValue?
    public var state: PromptState
    public var by: String?
    /// What this phone answered a question with.
    public var answer: String?

    public init(id: String, toolName: String, input: JSONValue?, state: PromptState, by: String?, answer: String? = nil) {
        self.id = id
        self.toolName = toolName
        self.input = input
        self.state = state
        self.by = by
        self.answer = answer
    }
}

public struct DesktopItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var what: String
    public init(id: String, what: String) {
        self.id = id
        self.what = what
    }
}

/// A turn's end. `stopped`: the person ended the turn (here, on the Mac, or wherever); it is not a failure.
public struct TurnItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var isError: Bool
    public var stopped = false
    public var result: String?
    public var durationMs: Int?
    /// When the turn ended, in ms: the Mac's. None for one read back.
    public var at: Int?

    public init(id: String, isError: Bool, stopped: Bool = false, result: String?, durationMs: Int?, at: Int? = nil) {
        self.id = id
        self.isError = isError
        self.stopped = stopped
        self.result = result
        self.durationMs = durationMs
        self.at = at
    }
}

/// The user's post-hook was sent after Claude's answer: what Claude says and does after this, to the turn's end, is the hook's.
public struct HookItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var text: String
    public init(id: String, text: String) {
        self.id = id
        self.text = text
    }
}

public enum CompactState: String, Equatable, Hashable, Sendable, Codable {
    /// It is compacting (a minute or so).
    case running
    case done
    /// The turn ended without it.
    case ended
}

/// Where the conversation was compacted.
public struct CompactItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var state: CompactState
    public init(id: String, state: CompactState) {
        self.id = id
        self.state = state
    }
}

public enum ShellStatus: String, Equatable, Hashable, Sendable, Codable {
    case running, done, failed, stopped
}

/// A command started from this phone's terminal: what it printed (raw, cleaned when shown), and how it stands.
public struct ShellItem: Equatable, Hashable, Sendable, Codable {
    public var id: String
    public var command: String
    public var output: String
    public var status: ShellStatus
    public var code: Int?
    /// It is reading a secret (a password): what is typed in reply is hidden.
    public var secret: Bool

    public init(id: String, command: String, output: String, status: ShellStatus, code: Int?, secret: Bool) {
        self.id = id
        self.command = command
        self.output = output
        self.status = status
        self.code = code
        self.secret = secret
    }
}

public enum ItemKind: String, Equatable, Hashable, Sendable, Codable {
    case user, assistant, step, prompt, desktop, turn, hook, compact, shell
}

/// One thing in a chat. Its id is unique within its kind: a block's, a step's, a prompt's.
public enum Item: Equatable, Hashable, Sendable, Codable {
    case user(UserItem)
    case assistant(AssistantItem)
    case step(StepItem)
    case prompt(PromptItem)
    case desktop(DesktopItem)
    case turn(TurnItem)
    case hook(HookItem)
    case compact(CompactItem)
    case shell(ShellItem)

    public var kind: ItemKind {
        switch self {
        case .user: .user
        case .assistant: .assistant
        case .step: .step
        case .prompt: .prompt
        case .desktop: .desktop
        case .turn: .turn
        case .hook: .hook
        case .compact: .compact
        case .shell: .shell
        }
    }

    public var id: String {
        switch self {
        case let .user(x): x.id
        case let .assistant(x): x.id
        case let .step(x): x.id
        case let .prompt(x): x.id
        case let .desktop(x): x.id
        case let .turn(x): x.id
        case let .hook(x): x.id
        case let .compact(x): x.id
        case let .shell(x): x.id
        }
    }

    /// Unique in a chat, whatever the kind: what a list keys its rows by.
    public var key: String { "\(kind.rawValue):\(id)" }

    /// The words a message, an answer or a hook carries ("" for the rest).
    public var text: String {
        switch self {
        case let .user(x): x.text
        case let .assistant(x): x.text
        case let .hook(x): x.text
        default: ""
        }
    }
}
