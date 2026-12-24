import Foundation

/// The pictures of a message this phone sent, kept on it so they can go back on the message when the Mac tells of it again without
/// them (it says only how many there were): after the chat was started over or let go, or the app closed.
public struct SentPhotos: Codable, Equatable, Sendable {
    public var clientId: String
    /// The chat it went to, as this run of Lantern's names it (`epoch`): a slot means nothing to another run.
    public var slot: String
    public var epoch: Int?
    /// The chat's conversation (RemoteChat's `session`), the name that lasts.
    public var session: String?
    public var text: String
    /// When it was sent, by this phone's clock.
    public var sentAt: Int
    /// When the Mac says it was sent, by its own clock (nil until it has told of the message).
    public var at: Int?
    /// What the chat's saved history dates it, once it was found there.
    public var toldAt: Int?
    /// When the Mac took it, by this phone's clock (nil: not yet).
    public var tookAt: Int?
    /// The Mac's name for the message, once known (UserItem's `record`).
    public var record: String?
    /// The names of its pictures' files, one for each.
    public var files: [String]
    /// For those fetched from the Mac while some are still to come, or never will: which of the message's pictures each file is
    /// (nil: all of them, in order), and those the Mac answered it hasn't. Optional, so lists written before them still read.
    public var places: [Int]?
    public var gone: [Int]?

    public init(clientId: String, slot: String, epoch: Int? = nil, session: String? = nil, text: String, sentAt: Int, at: Int? = nil, toldAt: Int? = nil, tookAt: Int? = nil, files: [String]) {
        self.clientId = clientId
        self.slot = slot
        self.epoch = epoch
        self.session = session
        self.text = text
        self.sentAt = sentAt
        self.at = at
        self.toldAt = toldAt
        self.tookAt = tookAt
        self.files = files
    }
}

/// How far the Mac's date for a message may be from the one its history gives it (one clock wrote both), as the Mac's own app
/// reckons it, in milliseconds.
private let datedBefore = 1_000
private let datedWithin = 120_000
/// The same when the history loaded doesn't reach back past the send: the message itself may be among the turns not loaded, so only
/// one dated right away is taken for it.
private let datedAtOnce = 10_000
/// How far this phone's clock is let be from the Mac's.
private let clocksApart = 60_000

/// What goes in one of a sent message's picture tiles: the picture, the quiet room for one on its way, or one not to be had.
public enum PhotoTile: Equatable, Sendable {
    case picture(String)
    case coming
    case missing
}

extension UserItem {
    /// Which of the message's pictures are neither here nor gone.
    public var picturesWanted: [Int] {
        if !thumbs.isEmpty, places == nil { return [] }
        let done = Set(places ?? []).union(gone ?? [])
        return (0 ..< images).filter { !done.contains($0) }
    }

    /// A tile for each of the message's pictures, so their room is there before they are. Nil when none is here or can be had:
    /// the count is then all there is to say. `canFetch`: the Mac can be asked for them; `notHad`: those that won't come now.
    public func photoTiles(canFetch: Bool, notHad: Set<Int>) -> [PhotoTile]? {
        guard images > 0 else { return nil }
        let coming = canFetch ? Set(picturesWanted).subtracting(notHad) : []
        guard !thumbs.isEmpty || !coming.isEmpty else { return nil }
        return (0 ..< images).map { i in
            let at = if let places { places.firstIndex(of: i) } else { Int?.some(i) }
            if let at, thumbs.indices.contains(at) { return .picture(thumbs[at]) }
            return coming.contains(i) ? .coming : .missing
        }
    }
}

private func words(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

/// Puts kept pictures back on the messages of one chat (`view`, at `slot`), and writes down in `records` what was learned of them.
/// `uri` says where a kept file is now. A message takes pictures only when nothing else could be meant: showing how many there were
/// is better than showing another message's picture.
public func putBackPhotos(_ records: inout [SentPhotos], in view: inout ChatView, slot: String, epoch: Int?, session: String?, uri: (String) -> String) {
    /// The conversation is the name that lasts; without it, the slot, in the run that named it.
    func ours(_ r: SentPhotos) -> Bool {
        if let mine = r.session, let session { return mine == session }
        return r.slot == slot && r.epoch == epoch
    }
    func put(_ record: SentPhotos, on index: Int) {
        guard case var .user(u) = view.items[index] else { return }
        if record.clientId.hasPrefix("record:") {
            // Fetched from the Mac, and maybe still filling up: the message is as the record says. A whole set it has stays.
            guard u.thumbs.isEmpty || u.places != nil, record.files.count <= u.images else { return }
            (u.places, u.gone) = (record.places, record.gone)
        } else {
            guard u.thumbs.isEmpty, u.images == record.files.count else { return }
        }
        u.thumbs = record.files.map(uri)
        view.items[index] = .user(u)
    }
    // The conversation of a chat that wasn't listed yet when the message was sent (a new one).
    if let session {
        for i in records.indices where records[i].session == nil && records[i].slot == slot && records[i].epoch == epoch { records[i].session = session }
    }
    // The Mac's name for a message: there is no doubt whose pictures they are.
    for i in view.items.indices {
        guard case let .user(u) = view.items[i], let id = u.record else { continue }
        // Each that names it: one that doesn't fit (`put` says) is not to keep another off.
        for record in records where record.record == id { put(record, on: i) }
    }
    // A message still under the id it was sent with: there is no doubt here either.
    var here: Set<String> = []
    for i in view.items.indices {
        guard case let .user(u) = view.items[i], u.id.hasPrefix("local-") else { continue }
        let clientId = String(u.id.dropFirst("local-".count))
        guard let r = records.firstIndex(where: { $0.clientId == clientId }) else { continue }
        here.insert(clientId)
        // The Mac told of it: where it is, and when it says it was sent.
        if u.sentBy != nil {
            records[r].slot = slot
            records[r].epoch = epoch
            if let session { records[r].session = session }
            if let at = u.at { records[r].at = at }
        }
        if let id = u.record { records[r].record = id }
        put(records[r], on: i)
    }
    // The others are found by what the history says of them, once all of it that is coming has come.
    guard !view.resetting else { return }
    let earliest = view.items.compactMap { if case let .user(u) = $0 { u.at } else { nil } }.min()
    func could(_ u: UserItem, be r: SentPhotos) -> Bool {
        guard ours(r), u.images == r.files.count else { return false }
        if let id = r.record, let theirs = u.record { return id == theirs }
        guard words(u.text) == words(r.text), let dated = u.at else { return false }
        if let told = r.toldAt { return dated == told }
        // Never told of by the Mac: it can't be placed, but it still is what a message dated around when it went may be.
        // (One fetched from the Mac is known by its name alone.)
        guard let at = r.at else { return r.record == nil && dated >= r.sentAt - clocksApart && dated <= (r.tookAt ?? r.sentAt) + datedWithin + clocksApart }
        let reachesBack = view.hidden == 0 || (earliest.map { $0 < at - datedBefore } ?? false)
        return dated >= at - datedBefore && dated <= at + (reachesBack ? datedWithin : datedAtOnce)
    }
    // Those the history tells of: no sender, and no id of this phone's.
    let told = view.items.indices.filter { i in
        guard case let .user(u) = view.items[i] else { return false }
        return !u.id.hasPrefix("local-") && u.sentBy == nil && u.images > 0
    }
    let open = records.indices.filter { !here.contains(records[$0].clientId) }
    for i in told {
        guard case let .user(u) = view.items[i] else { continue }
        let fitting = open.filter { could(u, be: records[$0]) }
        guard fitting.count == 1, let r = fitting.first, records[r].toldAt != nil || records[r].at != nil else { continue }
        // And no other message that record could be.
        let others = told.filter { other in
            guard case let .user(o) = view.items[other] else { return false }
            return could(o, be: records[r])
        }
        guard others == [i] else { continue }
        records[r].toldAt = u.at
        if let id = u.record { records[r].record = id }
        put(records[r], on: i)
    }
}
