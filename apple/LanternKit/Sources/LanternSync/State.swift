import LanternProtocol

/// The tokens a chat holds, and its model's context size when the Mac has said it.
public struct ContextUse: Equatable, Hashable, Sendable, Codable {
    public var tokens: Int
    public var window: Int?
    public init(tokens: Int, window: Int?) {
        self.tokens = tokens
        self.window = window
    }
}

/// The subscription's five-hour window, as the Mac last said it (the account's, the same in every chat).
public struct PlanUsage: Equatable, Hashable, Sendable, Codable {
    public struct Week: Equatable, Hashable, Sendable, Codable {
        public var used: Double
        public var resetsAt: Int?
        public init(used: Double, resetsAt: Int?) {
            self.used = used
            self.resetsAt = resetsAt
        }
    }

    public var updatedAt: Int?
    /// 0 to 1.
    public var used: Double
    /// Unix seconds.
    public var resetsAt: Int?
    public var status: String
    /// The weekly window, when the Mac says it (an older Mac doesn't).
    public var week: Week?
    /// The other Claude accounts' limits, each named.
    public var accounts: [RemoteAccountPlan]
    /// The default login hasn't said its limits (every chat so far ran on another account): `used`, `resetsAt` and `status`
    /// stand for nothing, and only `accounts` is read.
    public var defaultUnseen: Bool

    public init(updatedAt: Int? = nil, used: Double, resetsAt: Int?, status: String, week: Week? = nil, accounts: [RemoteAccountPlan] = [],
                defaultUnseen: Bool = false)
    {
        self.updatedAt = updatedAt
        self.used = used
        self.resetsAt = resetsAt
        self.status = status
        self.week = week
        self.accounts = accounts
        self.defaultUnseen = defaultUnseen
    }
}

public struct ChatView: Equatable, Sendable, Codable {
    public var items: [Item] = []
    /// What claude offers after a "/" in this chat (empty until the Mac says).
    public var commands: [RemoteCommand] = []
    /// The plan Claude keeps, as it last wrote it.
    public var todos: [RemoteTodo] = []
    public var context: ContextUse?
    /// What the chat still runs in the background (a dev server, a subagent).
    public var background: [String] = []
    /// The number of the last event applied (in `epoch`).
    public var seq = 0
    /// Earlier turns not loaded yet (Request::Earlier brings them).
    public var hidden = 0
    public var thinking = false
    /// A Reset in progress: pages after the first add to it.
    public var resetting = false
    /// While `resetting`: the number the Mac's pages were cut at. A live event above it came after the pages, so it is not theirs to hold back.
    public var resetSeq: Int?
    /// How many events a catch-up covered when this phone had followed the chat before (0: none, or the first time).
    public var caughtUp = 0
    /// Whether the Mac has sent the chat's history yet (what tells an empty chat from one still loading).
    public var loaded = false
    /// Why asking for the chat's history failed, while it has not come.
    public var loadError: String?
    /// The person stopped this turn: what the interrupt leaves behind is the stop's.
    public var stopping = false
    /// A turn is going, as far as this phone has heard it live.
    public var running = false
    /// Messages sent while a turn went that claude hasn't been seen to read: it takes those up as a turn of its own.
    public var unread: [String] = []
    /// While the Mac sends the chat over again: the photos this phone sent, by message, put back on the Mac's copies (which only
    /// say how many there were) whichever page they come in.
    public var photos: [String: [String]]?
    /// While the Mac sends the chat over again: the times its messages had, put back on copies that come with none.
    public var times: [String: Int]?

    public init() {}

    /// The prompts still open, oldest first (the decision shows the first).
    public var openPrompts: [PromptItem] {
        items.compactMap { if case let .prompt(p) = $0, p.state == .open { p } else { nil } }
    }
}

/// A chat this phone asked the Mac to start, kept until its chat is in the Mac's list.
public struct ChatStart: Equatable, Sendable, Codable {
    /// The phone's name for it: asked again by it, the Mac answers with the chat it made, never a second one.
    public var id: String
    public var project: String
    public var projectName: String
    /// The first message.
    public var text: String
    public var thumbs: [String]
    public var at: Int
    /// The chat the Mac made for it, once it has.
    public var slot: String?
    /// Why the Mac didn't make it (nil: it is being made).
    public var problem: String?
    /// Sent from its page before the chat was there, in order: they go after the first message.
    public var queued: [String] = []

    public init(id: String, project: String, projectName: String, text: String, thumbs: [String] = [], at: Int, slot: String? = nil, problem: String? = nil) {
        self.id = id
        self.project = project
        self.projectName = projectName
        self.text = text
        self.thumbs = thumbs
        self.at = at
        self.slot = slot
        self.problem = problem
    }
}

public struct SyncState: Equatable, Sendable {
    public var chats: [RemoteChat] = []
    /// The Mac run `chats` is the list of: after Lantern restarted, the last run's list names chats that may be others now.
    public var chatsEpoch: Int?
    /// The chats this phone asked for that the Mac hasn't listed yet, oldest first.
    public var starts: [ChatStart] = []
    /// When each working chat started, as its `active_at` stood when this phone first saw it working (which, unlike
    /// `active_at`, holds still while it works).
    public var workingSince: [String: Int] = [:]
    public var waiting: [Waiting] = []
    /// Whether the Mac has sent the chat list, and what waits, at least once (what tells "none" from "not yet").
    public var chatsLoaded = false
    public var waitingLoaded = false
    public var views: [String: ChatView] = [:]
    public var plan: PlanUsage?
    public var providerUsage: [String: ProviderUsage] = [:]
    /// The Mac's run the numbers in `views` belong to (its Welcome's).
    public var epoch: Int?
    public var desk: RemoteDesk?
    public var work: RemoteWork?
    /// The work web Claude sent that waits for the user's Run, oldest first.
    public var webCards: [RemoteWebCard] = []
    /// The Mac's One project: Home lists only its chats (nil: every project).
    public var single: RemoteSingle?

    public init() {}
}

public enum SyncAction: Sendable {
    case welcome(epoch: Int)
    case pushed(ServerMessage)
    /// The pending list; `observed`: the prompts each chat showed open before it was asked for (newer ones are left alone).
    case waiting([Waiting], observed: [String: [String]])
    /// The Mac agreed to mark a thread done, or open again: its list says so only a moment later.
    case threadResolved(slot: String, resolved: Bool)
    case desk(RemoteDesk)
    case work(RemoteWork)
    case webCards([RemoteWebCard])
    case sending(slot: String, clientId: String, text: String, at: Int, thumbs: [String] = [], opening: Bool = false)
    /// A message that waits for the Mac (written while it couldn't be reached, or lost with the link): it goes once the Mac is
    /// back. One already shown keeps its place and its photos.
    case held(slot: String, clientId: String, text: String, at: Int)
    /// A message that waited for a chat Lantern named afresh when it restarted: it moves to the chat's new name.
    case moved(from: String, to: String, clientId: String)
    /// The Mac said it has a message this phone sent (it went, or it had it already): it stops showing as going. `since`: when it
    /// was written; a copy the chat's history shows from then on, with no id (Lantern restarted after taking it), is that message.
    case sent(slot: String, clientId: String, since: Int)
    /// A message this phone sent leaves its chat (it is kept elsewhere: one that waited for a chat that couldn't be found again).
    case letGo(slot: String, clientId: String)
    case sendFailed(slot: String, clientId: String, error: String, stale: Bool = false)
    case loadStarted(slot: String)
    case loadFailed(slot: String, why: String)
    /// What this phone answered a question with (the Mac's events don't carry it).
    case answeredWith(slot: String, requestId: String, text: String)
    case earlier(slot: String, events: [RemoteEvent], hidden: Int)
    /// A chat closed a while ago: its messages are let go.
    case forget(slot: String)
    case startAdded(ChatStart)
    case startMade(id: String, slot: String)
    case startFailed(id: String, problem: String)
    case startAgain(id: String)
    case startQueued(id: String, text: String)
    case startGone(id: String)
}
