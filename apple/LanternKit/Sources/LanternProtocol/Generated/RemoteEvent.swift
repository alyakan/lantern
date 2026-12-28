// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// An event of a chat, as the phone sees it.
public enum RemoteEvent: Codable, Sendable, Hashable {
    /// What the user said, without the notes Lantern put before it; `sent_by`: "desktop", a phone's id, or none (history).
    case userText(UserText)
    /// Claude is thinking (the main thread; a subagent's thinking isn't sent).
    case thinking
    case textDelta(TextDelta)
    case assistantText(AssistantText)
    /// The card of the highlights block Claude wrote at the top of the reply `block_id`. A reply's text comes without the
    /// block; AssistantText leaves a reply with no card until this follows it.
    case highlights(HighlightsPayload)
    /// The reply `block_id` up to its last widget, in parts: words, and widgets drawn in place of their plain words. The
    /// reply's text says it all as words, so a phone that doesn't know this event loses nothing. Each one stands for all
    /// those before it.
    case widgets(Widgets)
    case toolStarted(ToolStarted)
    /// The step ended; its output isn't sent with it (the phone shows steps as a line each): only a few kinds of step's output
    /// is sent, and only when asked for (Request::StepOutput).
    case toolFinished(ToolFinished)
    /// A file the step changed, as counts: its diff is a request of its own.
    case fileEdited(FileEdited)
    case testsRan(TestsRan)
    /// The person stopped this chat's turn (here, on the Mac, or wherever it was asked for): the step that ends after it and
    /// the turn's own end are the stop's, not failures.
    case turnStopping
    case turnDone(TurnDone)
    /// Something waits for the user's answer: Allow or Deny, an approval, or a question (AskUserQuestion's input).
    case permissionRequested(PermissionRequested)
    case permissionWithdrawn(PermissionWithdrawn)
    case permissionResolved(PermissionResolved)
    /// Something only the desktop can answer: a merge proposal, a failed setup.
    case needsDesktop(NeedsDesktop)
    /// The user's post-hook (Settings > Hooks) was sent as a turn after Claude's answer, with what it asks: what Claude says and does
    /// after this, to the end of the turn, is the hook's, not the answer. A phone that doesn't know this event shows it all as before.
    case hookTurn(HookTurn)
    case sessionStarted(SessionStarted)
    case sessionEnded(SessionEnded)
    case asleep(Asleep)
    case conversationReset
    /// The conversation is being compacted (a minute or so): the chat says so until `Compacted` or the turn's end. A phone that
    /// doesn't know these two events shows nothing of a compaction, as before.
    case compacting
    /// The conversation was compacted: what came before it is a summary now, and the chat marks the place with a line.
    case compacted
    /// What the chat's claude offers after a "/" (extras: sent only to a phone that can read it).
    case commands(Commands)
    /// The plan Claude keeps, whole each time it changes (extras).
    case todos(Todos)
    /// How much of the model's context the chat holds, in tokens (extras). `window`: its size, when the Mac knows it (else the
    /// phone keeps the last it was told).
    case context(Context)
    /// What the chat still runs in the background (a dev server, a subagent), whole each time it changes: each one's description (extras).
    case background(Background)
    /// A command started from a phone (Request::Shell) is running. Only such commands are sent, never the Mac's own (extras).
    case shellStarted(ShellStarted)
    /// What that command printed, stdout and stderr together, as it comes (extras).
    case shellOutput(ShellOutput)
    /// The command turned echo off to read a secret (a password), or back on: the phone hides what is typed in reply (extras).
    case shellSecret(ShellSecret)
    /// The command ended: its exit code (none when a signal ended it), and whether it was stopped (extras).
    case shellDone(ShellDone)
    /// A `kind` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct UserText: Codable, Sendable, Hashable {
        public var at: Int?
        /// How many pictures went with it, when any did: only the count goes with the message.
        public var images: Int?
        /// The Mac's name for a message with pictures, to ask for them by (Request::MessagePicture).
        public var record: String?
        public var sentBy: String?
        public var text: String

        public init(at: Int? = nil, images: Int? = nil, record: String? = nil, sentBy: String? = nil, text: String) {
            self.at = at
            self.images = images
            self.record = record
            self.sentBy = sentBy
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case at
            case images
            case record
            case sentBy = "sent_by"
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            at = try c.decodeIfPresent(Int.self, forKey: .at)
            images = try c.decodeIfPresent(Int.self, forKey: .images)
            record = try c.decodeIfPresent(String.self, forKey: .record)
            sentBy = try c.decodeIfPresent(String.self, forKey: .sentBy)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(at, forKey: .at)
            try c.encodeIfPresent(images, forKey: .images)
            try c.encodeIfPresent(record, forKey: .record)
            try c.encodeIfPresent(sentBy, forKey: .sentBy)
            try c.encode(text, forKey: .text)
        }
    }

    public struct TextDelta: Codable, Sendable, Hashable {
        public var blockId: String
        public var text: String

        public init(blockId: String, text: String) {
            self.blockId = blockId
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case blockId = "block_id"
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            blockId = try c.decode(String.self, forKey: .blockId)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(blockId, forKey: .blockId)
            try c.encode(text, forKey: .text)
        }
    }

    public struct AssistantText: Codable, Sendable, Hashable {
        /// When the whole reply was said, left out when the Mac doesn't know.
        public var at: Int?
        public var blockId: String
        public var text: String

        public init(at: Int? = nil, blockId: String, text: String) {
            self.at = at
            self.blockId = blockId
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case at
            case blockId = "block_id"
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            at = try c.decodeIfPresent(Int.self, forKey: .at)
            blockId = try c.decode(String.self, forKey: .blockId)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(at, forKey: .at)
            try c.encode(blockId, forKey: .blockId)
            try c.encode(text, forKey: .text)
        }
    }

    public struct HighlightsPayload: Codable, Sendable, Hashable {
        public var blockId: String
        public var card: Highlights

        public init(blockId: String, card: Highlights) {
            self.blockId = blockId
            self.card = card
        }

        enum CodingKeys: String, CodingKey {
            case blockId = "block_id"
            case card
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            blockId = try c.decode(String.self, forKey: .blockId)
            card = try c.decode(Highlights.self, forKey: .card)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(blockId, forKey: .blockId)
            try c.encode(card, forKey: .card)
        }
    }

    public struct Widgets: Codable, Sendable, Hashable {
        public var blockId: String
        public var parts: [ReplyPart]

        public init(blockId: String, parts: [ReplyPart]) {
            self.blockId = blockId
            self.parts = parts
        }

        enum CodingKeys: String, CodingKey {
            case blockId = "block_id"
            case parts
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            blockId = try c.decode(String.self, forKey: .blockId)
            parts = try c.decode([ReplyPart].self, forKey: .parts)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(blockId, forKey: .blockId)
            try c.encode(parts, forKey: .parts)
        }
    }

    public struct ToolStarted: Codable, Sendable, Hashable {
        public var name: String
        public var summary: String
        public var toolUseId: String

        public init(name: String, summary: String, toolUseId: String) {
            self.name = name
            self.summary = summary
            self.toolUseId = toolUseId
        }

        enum CodingKeys: String, CodingKey {
            case name
            case summary
            case toolUseId = "tool_use_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            summary = try c.decode(String.self, forKey: .summary)
            toolUseId = try c.decode(String.self, forKey: .toolUseId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(name, forKey: .name)
            try c.encode(summary, forKey: .summary)
            try c.encode(toolUseId, forKey: .toolUseId)
        }
    }

    public struct ToolFinished: Codable, Sendable, Hashable {
        /// The step was turned away (declined, blocked by a permission or a hook, or refused by the tool's own guard) and not a
        /// failure of the work: shown calmly, never red. Left out when it wasn't, and from a Mac that doesn't say.
        public var blocked: Bool?
        public var isError: Bool
        public var toolUseId: String

        public init(blocked: Bool? = nil, isError: Bool, toolUseId: String) {
            self.blocked = blocked
            self.isError = isError
            self.toolUseId = toolUseId
        }

        enum CodingKeys: String, CodingKey {
            case blocked
            case isError = "is_error"
            case toolUseId = "tool_use_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            blocked = try c.decodeIfPresent(Bool.self, forKey: .blocked)
            isError = try c.decode(Bool.self, forKey: .isError)
            toolUseId = try c.decode(String.self, forKey: .toolUseId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(blocked, forKey: .blocked)
            try c.encode(isError, forKey: .isError)
            try c.encode(toolUseId, forKey: .toolUseId)
        }
    }

    public struct FileEdited: Codable, Sendable, Hashable {
        public var added: Int
        public var created: Bool
        public var path: String
        public var removed: Int
        public var toolUseId: String

        public init(added: Int, created: Bool, path: String, removed: Int, toolUseId: String) {
            self.added = added
            self.created = created
            self.path = path
            self.removed = removed
            self.toolUseId = toolUseId
        }

        enum CodingKeys: String, CodingKey {
            case added
            case created
            case path
            case removed
            case toolUseId = "tool_use_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            added = try c.decode(Int.self, forKey: .added)
            created = try c.decode(Bool.self, forKey: .created)
            path = try c.decode(String.self, forKey: .path)
            removed = try c.decode(Int.self, forKey: .removed)
            toolUseId = try c.decode(String.self, forKey: .toolUseId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(added, forKey: .added)
            try c.encode(created, forKey: .created)
            try c.encode(path, forKey: .path)
            try c.encode(removed, forKey: .removed)
            try c.encode(toolUseId, forKey: .toolUseId)
        }
    }

    public struct TestsRan: Codable, Sendable, Hashable {
        public var command: String
        public var failed: Int
        public var passed: Int
        public var skipped: Int
        public var toolUseId: String

        public init(command: String, failed: Int, passed: Int, skipped: Int, toolUseId: String) {
            self.command = command
            self.failed = failed
            self.passed = passed
            self.skipped = skipped
            self.toolUseId = toolUseId
        }

        enum CodingKeys: String, CodingKey {
            case command
            case failed
            case passed
            case skipped
            case toolUseId = "tool_use_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            command = try c.decode(String.self, forKey: .command)
            failed = try c.decode(Int.self, forKey: .failed)
            passed = try c.decode(Int.self, forKey: .passed)
            skipped = try c.decode(Int.self, forKey: .skipped)
            toolUseId = try c.decode(String.self, forKey: .toolUseId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(command, forKey: .command)
            try c.encode(failed, forKey: .failed)
            try c.encode(passed, forKey: .passed)
            try c.encode(skipped, forKey: .skipped)
            try c.encode(toolUseId, forKey: .toolUseId)
        }
    }

    public struct TurnDone: Codable, Sendable, Hashable {
        /// When the turn ended, in ms: the Mac's, as it went out. None for one read back.
        public var at: Int?
        /// The model's context size in tokens, when this turn's result said (what "context used" is a share of).
        public var contextWindow: Int?
        public var durationMs: Int?
        public var isError: Bool
        public var result: String?

        public init(at: Int? = nil, contextWindow: Int? = nil, durationMs: Int? = nil, isError: Bool, result: String? = nil) {
            self.at = at
            self.contextWindow = contextWindow
            self.durationMs = durationMs
            self.isError = isError
            self.result = result
        }

        enum CodingKeys: String, CodingKey {
            case at
            case contextWindow = "context_window"
            case durationMs = "duration_ms"
            case isError = "is_error"
            case result
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            at = try c.decodeIfPresent(Int.self, forKey: .at)
            contextWindow = try c.decodeIfPresent(Int.self, forKey: .contextWindow)
            durationMs = try c.decodeIfPresent(Int.self, forKey: .durationMs)
            isError = try c.decode(Bool.self, forKey: .isError)
            result = try c.decodeIfPresent(String.self, forKey: .result)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(at, forKey: .at)
            try c.encodeIfPresent(contextWindow, forKey: .contextWindow)
            try c.encodeIfPresent(durationMs, forKey: .durationMs)
            try c.encode(isError, forKey: .isError)
            try c.encodeIfPresent(result, forKey: .result)
        }
    }

    public struct PermissionRequested: Codable, Sendable, Hashable {
        public var input: JSONValue?
        public var requestId: String
        public var toolName: String

        public init(input: JSONValue? = nil, requestId: String, toolName: String) {
            self.input = input
            self.requestId = requestId
            self.toolName = toolName
        }

        enum CodingKeys: String, CodingKey {
            case input
            case requestId = "request_id"
            case toolName = "tool_name"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            input = try c.decodeIfPresent(JSONValue.self, forKey: .input)
            requestId = try c.decode(String.self, forKey: .requestId)
            toolName = try c.decode(String.self, forKey: .toolName)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(input, forKey: .input)
            try c.encode(requestId, forKey: .requestId)
            try c.encode(toolName, forKey: .toolName)
        }
    }

    public struct PermissionWithdrawn: Codable, Sendable, Hashable {
        public var requestId: String

        public init(requestId: String) {
            self.requestId = requestId
        }

        enum CodingKeys: String, CodingKey {
            case requestId = "request_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            requestId = try c.decode(String.self, forKey: .requestId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(requestId, forKey: .requestId)
        }
    }

    public struct PermissionResolved: Codable, Sendable, Hashable {
        public var allow: Bool
        public var by: String
        public var requestId: String

        public init(allow: Bool, by: String, requestId: String) {
            self.allow = allow
            self.by = by
            self.requestId = requestId
        }

        enum CodingKeys: String, CodingKey {
            case allow
            case by
            case requestId = "request_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            allow = try c.decode(Bool.self, forKey: .allow)
            by = try c.decode(String.self, forKey: .by)
            requestId = try c.decode(String.self, forKey: .requestId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(allow, forKey: .allow)
            try c.encode(by, forKey: .by)
            try c.encode(requestId, forKey: .requestId)
        }
    }

    public struct NeedsDesktop: Codable, Sendable, Hashable {
        public var what: String

        public init(what: String) {
            self.what = what
        }

        enum CodingKeys: String, CodingKey {
            case what
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            what = try c.decode(String.self, forKey: .what)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(what, forKey: .what)
        }
    }

    public struct HookTurn: Codable, Sendable, Hashable {
        public var text: String

        public init(text: String) {
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(text, forKey: .text)
        }
    }

    public struct SessionStarted: Codable, Sendable, Hashable {
        public var sessionId: String

        public init(sessionId: String) {
            self.sessionId = sessionId
        }

        enum CodingKeys: String, CodingKey {
            case sessionId = "session_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            sessionId = try c.decode(String.self, forKey: .sessionId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(sessionId, forKey: .sessionId)
        }
    }

    public struct SessionEnded: Codable, Sendable, Hashable {
        public var code: Int?

        public init(code: Int? = nil) {
            self.code = code
        }

        enum CodingKeys: String, CodingKey {
            case code
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            code = try c.decodeIfPresent(Int.self, forKey: .code)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(code, forKey: .code)
        }
    }

    public struct Asleep: Codable, Sendable, Hashable {
        public var asleep: Bool

        public init(asleep: Bool) {
            self.asleep = asleep
        }

        enum CodingKeys: String, CodingKey {
            case asleep
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            asleep = try c.decode(Bool.self, forKey: .asleep)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(asleep, forKey: .asleep)
        }
    }

    public struct Commands: Codable, Sendable, Hashable {
        public var commands: [RemoteCommand]

        public init(commands: [RemoteCommand]) {
            self.commands = commands
        }

        enum CodingKeys: String, CodingKey {
            case commands
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            commands = try c.decode([RemoteCommand].self, forKey: .commands)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(commands, forKey: .commands)
        }
    }

    public struct Todos: Codable, Sendable, Hashable {
        public var items: [RemoteTodo]

        public init(items: [RemoteTodo]) {
            self.items = items
        }

        enum CodingKeys: String, CodingKey {
            case items
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            items = try c.decode([RemoteTodo].self, forKey: .items)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(items, forKey: .items)
        }
    }

    public struct Context: Codable, Sendable, Hashable {
        public var tokens: Int
        public var window: Int?

        public init(tokens: Int, window: Int? = nil) {
            self.tokens = tokens
            self.window = window
        }

        enum CodingKeys: String, CodingKey {
            case tokens
            case window
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            tokens = try c.decode(Int.self, forKey: .tokens)
            window = try c.decodeIfPresent(Int.self, forKey: .window)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(tokens, forKey: .tokens)
            try c.encodeIfPresent(window, forKey: .window)
        }
    }

    public struct Background: Codable, Sendable, Hashable {
        public var tasks: [String]

        public init(tasks: [String]) {
            self.tasks = tasks
        }

        enum CodingKeys: String, CodingKey {
            case tasks
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            tasks = try c.decode([String].self, forKey: .tasks)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(tasks, forKey: .tasks)
        }
    }

    public struct ShellStarted: Codable, Sendable, Hashable {
        public var command: String
        public var id: String

        public init(command: String, id: String) {
            self.command = command
            self.id = id
        }

        enum CodingKeys: String, CodingKey {
            case command
            case id
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            command = try c.decode(String.self, forKey: .command)
            id = try c.decode(String.self, forKey: .id)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(command, forKey: .command)
            try c.encode(id, forKey: .id)
        }
    }

    public struct ShellOutput: Codable, Sendable, Hashable {
        public var id: String
        public var text: String

        public init(id: String, text: String) {
            self.id = id
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case id
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(text, forKey: .text)
        }
    }

    public struct ShellSecret: Codable, Sendable, Hashable {
        public var id: String
        public var secret: Bool

        public init(id: String, secret: Bool) {
            self.id = id
            self.secret = secret
        }

        enum CodingKeys: String, CodingKey {
            case id
            case secret
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            secret = try c.decode(Bool.self, forKey: .secret)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(secret, forKey: .secret)
        }
    }

    public struct ShellDone: Codable, Sendable, Hashable {
        public var code: Int?
        public var id: String
        public var stopped: Bool

        public init(code: Int? = nil, id: String, stopped: Bool) {
            self.code = code
            self.id = id
            self.stopped = stopped
        }

        enum CodingKeys: String, CodingKey {
            case code
            case id
            case stopped
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            code = try c.decodeIfPresent(Int.self, forKey: .code)
            id = try c.decode(String.self, forKey: .id)
            stopped = try c.decode(Bool.self, forKey: .stopped)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(code, forKey: .code)
            try c.encode(id, forKey: .id)
            try c.encode(stopped, forKey: .stopped)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "kind"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "user_text": self = .userText(try UserText(from: decoder))
        case "thinking": self = .thinking
        case "text_delta": self = .textDelta(try TextDelta(from: decoder))
        case "assistant_text": self = .assistantText(try AssistantText(from: decoder))
        case "highlights": self = .highlights(try HighlightsPayload(from: decoder))
        case "widgets": self = .widgets(try Widgets(from: decoder))
        case "tool_started": self = .toolStarted(try ToolStarted(from: decoder))
        case "tool_finished": self = .toolFinished(try ToolFinished(from: decoder))
        case "file_edited": self = .fileEdited(try FileEdited(from: decoder))
        case "tests_ran": self = .testsRan(try TestsRan(from: decoder))
        case "turn_stopping": self = .turnStopping
        case "turn_done": self = .turnDone(try TurnDone(from: decoder))
        case "permission_requested": self = .permissionRequested(try PermissionRequested(from: decoder))
        case "permission_withdrawn": self = .permissionWithdrawn(try PermissionWithdrawn(from: decoder))
        case "permission_resolved": self = .permissionResolved(try PermissionResolved(from: decoder))
        case "needs_desktop": self = .needsDesktop(try NeedsDesktop(from: decoder))
        case "hook_turn": self = .hookTurn(try HookTurn(from: decoder))
        case "session_started": self = .sessionStarted(try SessionStarted(from: decoder))
        case "session_ended": self = .sessionEnded(try SessionEnded(from: decoder))
        case "asleep": self = .asleep(try Asleep(from: decoder))
        case "conversation_reset": self = .conversationReset
        case "compacting": self = .compacting
        case "compacted": self = .compacted
        case "commands": self = .commands(try Commands(from: decoder))
        case "todos": self = .todos(try Todos(from: decoder))
        case "context": self = .context(try Context(from: decoder))
        case "background": self = .background(try Background(from: decoder))
        case "shell_started": self = .shellStarted(try ShellStarted(from: decoder))
        case "shell_output": self = .shellOutput(try ShellOutput(from: decoder))
        case "shell_secret": self = .shellSecret(try ShellSecret(from: decoder))
        case "shell_done": self = .shellDone(try ShellDone(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case let .userText(payload):
            try c.encode("user_text", forKey: .tag)
            try payload.encode(to: encoder)
        case .thinking:
            try c.encode("thinking", forKey: .tag)
        case let .textDelta(payload):
            try c.encode("text_delta", forKey: .tag)
            try payload.encode(to: encoder)
        case let .assistantText(payload):
            try c.encode("assistant_text", forKey: .tag)
            try payload.encode(to: encoder)
        case let .highlights(payload):
            try c.encode("highlights", forKey: .tag)
            try payload.encode(to: encoder)
        case let .widgets(payload):
            try c.encode("widgets", forKey: .tag)
            try payload.encode(to: encoder)
        case let .toolStarted(payload):
            try c.encode("tool_started", forKey: .tag)
            try payload.encode(to: encoder)
        case let .toolFinished(payload):
            try c.encode("tool_finished", forKey: .tag)
            try payload.encode(to: encoder)
        case let .fileEdited(payload):
            try c.encode("file_edited", forKey: .tag)
            try payload.encode(to: encoder)
        case let .testsRan(payload):
            try c.encode("tests_ran", forKey: .tag)
            try payload.encode(to: encoder)
        case .turnStopping:
            try c.encode("turn_stopping", forKey: .tag)
        case let .turnDone(payload):
            try c.encode("turn_done", forKey: .tag)
            try payload.encode(to: encoder)
        case let .permissionRequested(payload):
            try c.encode("permission_requested", forKey: .tag)
            try payload.encode(to: encoder)
        case let .permissionWithdrawn(payload):
            try c.encode("permission_withdrawn", forKey: .tag)
            try payload.encode(to: encoder)
        case let .permissionResolved(payload):
            try c.encode("permission_resolved", forKey: .tag)
            try payload.encode(to: encoder)
        case let .needsDesktop(payload):
            try c.encode("needs_desktop", forKey: .tag)
            try payload.encode(to: encoder)
        case let .hookTurn(payload):
            try c.encode("hook_turn", forKey: .tag)
            try payload.encode(to: encoder)
        case let .sessionStarted(payload):
            try c.encode("session_started", forKey: .tag)
            try payload.encode(to: encoder)
        case let .sessionEnded(payload):
            try c.encode("session_ended", forKey: .tag)
            try payload.encode(to: encoder)
        case let .asleep(payload):
            try c.encode("asleep", forKey: .tag)
            try payload.encode(to: encoder)
        case .conversationReset:
            try c.encode("conversation_reset", forKey: .tag)
        case .compacting:
            try c.encode("compacting", forKey: .tag)
        case .compacted:
            try c.encode("compacted", forKey: .tag)
        case let .commands(payload):
            try c.encode("commands", forKey: .tag)
            try payload.encode(to: encoder)
        case let .todos(payload):
            try c.encode("todos", forKey: .tag)
            try payload.encode(to: encoder)
        case let .context(payload):
            try c.encode("context", forKey: .tag)
            try payload.encode(to: encoder)
        case let .background(payload):
            try c.encode("background", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shellStarted(payload):
            try c.encode("shell_started", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shellOutput(payload):
            try c.encode("shell_output", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shellSecret(payload):
            try c.encode("shell_secret", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shellDone(payload):
            try c.encode("shell_done", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
