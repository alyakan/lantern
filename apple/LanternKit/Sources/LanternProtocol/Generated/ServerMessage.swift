// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// Lantern's message.
public enum ServerMessage: Codable, Sendable, Hashable {
    /// The answer to Hello. `protocol` differs from the phone's: it stops and says which side to update.
    /// `epoch`: this run of Lantern's (see Request::Subscribe).
    case welcome(Welcome)
    /// The answer to request `id`: `ok` with its result, or `error` with why (for the user).
    case response(Response)
    case event(Event)
    /// The chat `slot` from its start (the transcript, then what is kept), to show in place of what the phone had: when it
    /// first subscribes, or was too far behind. It comes in pages: page 0 starts over, later pages add to it, and `done`
    /// is the last. Live events follow from `seq`.
    /// `hidden`: how many earlier turns it leaves out (the last ones come first; Request::Earlier brings the rest).
    case reset(Reset)
    /// The chat list changed (a chat opened, closed, or moved on).
    case chats(Chats)
    /// Independent provider account snapshots. Only sent to a phone that advertised "provider_usage".
    case providerUsage(ProviderUsagePayload)
    /// The subscription's five-hour window (and its weekly one, when known), for the whole account: `used` from 0 to 1, `resets_at` in unix seconds, and the
    /// CLI's status for it ("allowed", "allowed_warning", "rejected"). Sent when it first connects and when it changes, and
    /// only to a phone that said "extras".
    case plan(Plan)
    /// The Desk changed (see Request::Desk). Only sent to a phone that said "desk".
    case desk(Desk)
    /// The Mac's One project (None: every project), when it first connects once the window has said one, and when it changes.
    /// Only sent to a phone that said "single".
    case single(Single)
    /// Your work changed (see Request::Work). Only sent to a phone that said "work".
    case work(Work)
    /// The work web Claude sent that waits for the user's Run changed (see Request::WebCards). Only sent to a phone that said
    /// "webclaude".
    case webCards(WebCards)
    /// A `type` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct Welcome: Codable, Sendable, Hashable {
        /// The public `name:port` a paired phone can reach this Mac at from anywhere, while the Mac's "Reach this Mac from
        /// anywhere" is on (see anywhere.rs): dialled over TLS, beside `hosts`. A phone keeps what the latest welcome says,
        /// none included.
        public var anywhere: String?
        public var appVersion: String
        public var epoch: Int
        /// What this Mac can do beyond protocol 1, by name ("controls": Request::Controls and what goes with it). A Mac that
        /// is older says nothing, and a phone doesn't ask it for what it hasn't got.
        public var features: [String]
        /// The addresses the Mac can be reached at now, local ones first then Tailscale's: the phone keeps them in place
        /// of what the QR code said, so a Mac whose address changed (or that joined Tailscale) is still found.
        public var hosts: [String]
        public var macName: String
        public var `protocol`: Int

        public init(anywhere: String? = nil, appVersion: String, epoch: Int, features: [String] = [], hosts: [String] = [], macName: String, `protocol`: Int) {
            self.anywhere = anywhere
            self.appVersion = appVersion
            self.epoch = epoch
            self.features = features
            self.hosts = hosts
            self.macName = macName
            self.`protocol` = `protocol`
        }

        enum CodingKeys: String, CodingKey {
            case anywhere
            case appVersion = "app_version"
            case epoch
            case features
            case hosts
            case macName = "mac_name"
            case `protocol`
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            anywhere = try c.decodeIfPresent(String.self, forKey: .anywhere)
            appVersion = try c.decode(String.self, forKey: .appVersion)
            epoch = try c.decode(Int.self, forKey: .epoch)
            features = try c.decodeIfPresent([String].self, forKey: .features) ?? []
            hosts = try c.decodeIfPresent([String].self, forKey: .hosts) ?? []
            macName = try c.decode(String.self, forKey: .macName)
            `protocol` = try c.decode(Int.self, forKey: .protocol)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(anywhere, forKey: .anywhere)
            try c.encode(appVersion, forKey: .appVersion)
            try c.encode(epoch, forKey: .epoch)
            try c.encode(features, forKey: .features)
            try c.encode(hosts, forKey: .hosts)
            try c.encode(macName, forKey: .macName)
            try c.encode(`protocol`, forKey: .protocol)
        }
    }

    public struct Response: Codable, Sendable, Hashable {
        public var error: String?
        public var id: Int
        public var ok: JSONValue?

        public init(error: String? = nil, id: Int, ok: JSONValue? = nil) {
            self.error = error
            self.id = id
            self.ok = ok
        }

        enum CodingKeys: String, CodingKey {
            case error
            case id
            case ok
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            error = try c.decodeIfPresent(String.self, forKey: .error)
            id = try c.decode(Int.self, forKey: .id)
            ok = try c.decodeIfPresent(JSONValue.self, forKey: .ok)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(error, forKey: .error)
            try c.encode(id, forKey: .id)
            try c.encodeIfPresent(ok, forKey: .ok)
        }
    }

    public struct Event: Codable, Sendable, Hashable {
        public var event: RemoteEvent
        public var seq: Int
        public var slot: String

        public init(event: RemoteEvent, seq: Int, slot: String) {
            self.event = event
            self.seq = seq
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case event
            case seq
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            event = try c.decode(RemoteEvent.self, forKey: .event)
            seq = try c.decode(Int.self, forKey: .seq)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(event, forKey: .event)
            try c.encode(seq, forKey: .seq)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Reset: Codable, Sendable, Hashable {
        public var done: Bool
        public var events: [RemoteEvent]
        public var hidden: Int
        public var page: Int
        public var seq: Int
        public var slot: String

        public init(done: Bool, events: [RemoteEvent], hidden: Int, page: Int, seq: Int, slot: String) {
            self.done = done
            self.events = events
            self.hidden = hidden
            self.page = page
            self.seq = seq
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case done
            case events
            case hidden
            case page
            case seq
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            done = try c.decode(Bool.self, forKey: .done)
            events = try c.decode([RemoteEvent].self, forKey: .events)
            hidden = try c.decode(Int.self, forKey: .hidden)
            page = try c.decode(Int.self, forKey: .page)
            seq = try c.decode(Int.self, forKey: .seq)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(done, forKey: .done)
            try c.encode(events, forKey: .events)
            try c.encode(hidden, forKey: .hidden)
            try c.encode(page, forKey: .page)
            try c.encode(seq, forKey: .seq)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Chats: Codable, Sendable, Hashable {
        public var chats: [RemoteChat]

        public init(chats: [RemoteChat]) {
            self.chats = chats
        }

        enum CodingKeys: String, CodingKey {
            case chats
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            chats = try c.decode([RemoteChat].self, forKey: .chats)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(chats, forKey: .chats)
        }
    }

    public struct ProviderUsagePayload: Codable, Sendable, Hashable {
        public var usage: [ProviderUsage]

        public init(usage: [ProviderUsage]) {
            self.usage = usage
        }

        enum CodingKeys: String, CodingKey {
            case usage
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            usage = try c.decode([ProviderUsage].self, forKey: .usage)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(usage, forKey: .usage)
        }
    }

    public struct Plan: Codable, Sendable, Hashable {
        /// The other Claude accounts' limits, each its own (the fields above are the default login's). An older phone ignores it.
        public var accounts: [RemoteAccountPlan]?
        /// The default login hasn't said its limits yet (every chat so far ran on another account): `used`, `resets_at` and
        /// `status` above stand for nothing, and only `accounts` is to be read. An older phone ignores it.
        public var defaultUnseen: Bool?
        public var resetsAt: Int?
        public var status: String
        public var updatedAt: Int?
        public var used: Double
        public var weekResetsAt: Int?
        /// The weekly window, when the Mac knows it: how much of it (0 to 1) and when it resets. An older phone ignores both.
        public var weekUsed: Double?

        public init(accounts: [RemoteAccountPlan]? = nil, defaultUnseen: Bool? = nil, resetsAt: Int? = nil, status: String, updatedAt: Int? = nil, used: Double, weekResetsAt: Int? = nil, weekUsed: Double? = nil) {
            self.accounts = accounts
            self.defaultUnseen = defaultUnseen
            self.resetsAt = resetsAt
            self.status = status
            self.updatedAt = updatedAt
            self.used = used
            self.weekResetsAt = weekResetsAt
            self.weekUsed = weekUsed
        }

        enum CodingKeys: String, CodingKey {
            case accounts
            case defaultUnseen = "default_unseen"
            case resetsAt = "resets_at"
            case status
            case updatedAt = "updated_at"
            case used
            case weekResetsAt = "week_resets_at"
            case weekUsed = "week_used"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            accounts = try c.decodeIfPresent([RemoteAccountPlan].self, forKey: .accounts)
            defaultUnseen = try c.decodeIfPresent(Bool.self, forKey: .defaultUnseen)
            resetsAt = try c.decodeIfPresent(Int.self, forKey: .resetsAt)
            status = try c.decode(String.self, forKey: .status)
            updatedAt = try c.decodeIfPresent(Int.self, forKey: .updatedAt)
            used = try c.decode(Double.self, forKey: .used)
            weekResetsAt = try c.decodeIfPresent(Int.self, forKey: .weekResetsAt)
            weekUsed = try c.decodeIfPresent(Double.self, forKey: .weekUsed)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(accounts, forKey: .accounts)
            try c.encodeIfPresent(defaultUnseen, forKey: .defaultUnseen)
            try c.encodeIfPresent(resetsAt, forKey: .resetsAt)
            try c.encode(status, forKey: .status)
            try c.encodeIfPresent(updatedAt, forKey: .updatedAt)
            try c.encode(used, forKey: .used)
            try c.encodeIfPresent(weekResetsAt, forKey: .weekResetsAt)
            try c.encodeIfPresent(weekUsed, forKey: .weekUsed)
        }
    }

    public struct Desk: Codable, Sendable, Hashable {
        public var desk: RemoteDesk

        public init(desk: RemoteDesk) {
            self.desk = desk
        }

        enum CodingKeys: String, CodingKey {
            case desk
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            desk = try c.decode(RemoteDesk.self, forKey: .desk)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(desk, forKey: .desk)
        }
    }

    public struct Single: Codable, Sendable, Hashable {
        public var single: RemoteSingle?

        public init(single: RemoteSingle? = nil) {
            self.single = single
        }

        enum CodingKeys: String, CodingKey {
            case single
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            single = try c.decodeIfPresent(RemoteSingle.self, forKey: .single)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(single, forKey: .single)
        }
    }

    public struct Work: Codable, Sendable, Hashable {
        public var work: RemoteWork

        public init(work: RemoteWork) {
            self.work = work
        }

        enum CodingKeys: String, CodingKey {
            case work
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            work = try c.decode(RemoteWork.self, forKey: .work)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(work, forKey: .work)
        }
    }

    public struct WebCards: Codable, Sendable, Hashable {
        public var cards: [RemoteWebCard]

        public init(cards: [RemoteWebCard]) {
            self.cards = cards
        }

        enum CodingKeys: String, CodingKey {
            case cards
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            cards = try c.decode([RemoteWebCard].self, forKey: .cards)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(cards, forKey: .cards)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "type"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "welcome": self = .welcome(try Welcome(from: decoder))
        case "response": self = .response(try Response(from: decoder))
        case "event": self = .event(try Event(from: decoder))
        case "reset": self = .reset(try Reset(from: decoder))
        case "chats": self = .chats(try Chats(from: decoder))
        case "provider_usage": self = .providerUsage(try ProviderUsagePayload(from: decoder))
        case "plan": self = .plan(try Plan(from: decoder))
        case "desk": self = .desk(try Desk(from: decoder))
        case "single": self = .single(try Single(from: decoder))
        case "work": self = .work(try Work(from: decoder))
        case "web_cards": self = .webCards(try WebCards(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case let .welcome(payload):
            try c.encode("welcome", forKey: .tag)
            try payload.encode(to: encoder)
        case let .response(payload):
            try c.encode("response", forKey: .tag)
            try payload.encode(to: encoder)
        case let .event(payload):
            try c.encode("event", forKey: .tag)
            try payload.encode(to: encoder)
        case let .reset(payload):
            try c.encode("reset", forKey: .tag)
            try payload.encode(to: encoder)
        case let .chats(payload):
            try c.encode("chats", forKey: .tag)
            try payload.encode(to: encoder)
        case let .providerUsage(payload):
            try c.encode("provider_usage", forKey: .tag)
            try payload.encode(to: encoder)
        case let .plan(payload):
            try c.encode("plan", forKey: .tag)
            try payload.encode(to: encoder)
        case let .desk(payload):
            try c.encode("desk", forKey: .tag)
            try payload.encode(to: encoder)
        case let .single(payload):
            try c.encode("single", forKey: .tag)
            try payload.encode(to: encoder)
        case let .work(payload):
            try c.encode("work", forKey: .tag)
            try payload.encode(to: encoder)
        case let .webCards(payload):
            try c.encode("web_cards", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
