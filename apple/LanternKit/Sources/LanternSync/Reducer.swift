import Foundation
import LanternProtocol

/// How much of a terminal command's output is kept (its end).
public let shellKeepChars = 60000

/// The client id a message's `sent_by` ends with ("phone-…:<client id>").
private func clientId(of sentBy: String?) -> String? {
    guard let sentBy, let colon = sentBy.lastIndex(of: ":") else { return nil }
    return String(sentBy[sentBy.index(after: colon)...])
}

private func upsert(_ items: [Item], _ item: Item, merge: ((Item) -> Item)? = nil) -> [Item] {
    guard let i = items.firstIndex(where: { $0.kind == item.kind && $0.id == item.id }) else { return items + [item] }
    var next = items
    next[i] = merge?(items[i]) ?? item
    return next
}

private func mapUser(_ items: [Item], _ id: String, _ f: (inout UserItem) -> Void) -> [Item] {
    items.map { if case var .user(u) = $0, u.id == id { f(&u); return .user(u) } else { return $0 } }
}

private func mapPrompt(_ items: [Item], _ id: String, _ f: (inout PromptItem) -> Void) -> [Item] {
    items.map { if case var .prompt(p) = $0, p.id == id { f(&p); return .prompt(p) } else { return $0 } }
}

private func mapShell(_ items: [Item], _ id: String, _ f: (inout ShellItem) -> Void) -> [Item] {
    items.map { if case var .shell(s) = $0, s.id == id { f(&s); return .shell(s) } else { return $0 } }
}

/// The step a file edit or test run belongs to (one that started it, or a new one when catching up mid-turn).
private func onStep(_ items: [Item], _ id: String, _ f: (inout StepItem) -> Void) -> [Item] {
    let base = items.contains { $0.kind == .step && $0.id == id } ? items : items + [.step(StepItem(id: id))]
    return base.map { if case var .step(s) = $0, s.id == id { f(&s); return .step(s) } else { return $0 } }
}

private func isCompacting(_ item: Item) -> Bool {
    if case let .compact(c) = item { c.state == .running } else { false }
}

/// The id of the message (or hook) that began the current turn.
private func began(_ items: [Item], hooks: Bool) -> String? {
    items.last { $0.kind == .user || (hooks && $0.kind == .hook) }?.id
}

/// A new compaction's id: named for the message that began its turn, like the turn's end, so an earlier page (built on its
/// own) never names one the same as a later page's. A second one in the same turn is numbered.
private func compactId(_ items: [Item]) -> String {
    let base = "compact-\(began(items, hooks: false) ?? "start")"
    let taken = items.filter { $0.kind == .compact && ($0.id == base || $0.id.hasPrefix("\(base)-")) }.count
    return taken > 0 ? "\(base)-\(taken)" : base
}

private func keepEnd(_ text: String) -> String {
    text.count > shellKeepChars ? String(text.suffix(shellKeepChars)) : text
}

/// Whether the Mac's copy of a message this phone sent is in the chat (it carries who sent it).
private func echoed(_ view: ChatView, _ cid: String) -> Bool {
    view.items.contains { if case let .user(u) = $0 { u.id == "local-\(cid)" && u.sentBy != nil } else { false } }
}

/// The times a chat's messages had, to give back to copies that come with none (an agent whose records keep none): by each
/// one's id, and with `byWords` by what it says, when only one message says that.
private func knownTimes(_ items: [Item], byWords: Bool) -> [String: Int] {
    let said = items.compactMap { if case let .user(u) = $0 { u } else { nil } }
    var times: [String: Int] = [:]
    for u in said { times["id:\(u.id)"] = u.at }
    for case let .assistant(a) in items { times["reply:\(a.id)"] = a.at }
    guard byWords else { return times }
    for (text, alike) in Dictionary(grouping: said, by: \.text) where alike.count == 1 { times["said:\(text)"] = alike[0].at }
    return times
}

/// Those times on the messages of `items` that have none. A time already there stays, and none is guessed.
private func keepTimes(_ items: [Item], known: [String: Int], byWords: Bool = false) -> [Item] {
    var said: [String: Int] = [:]
    if byWords { for case let .user(u) in items { said[u.text, default: 0] += 1 } }
    return items.map { item in
        if case var .assistant(a) = item, a.at == nil {
            a.at = known["reply:\(a.id)"]
            return .assistant(a)
        }
        guard case var .user(u) = item, u.at == nil else { return item }
        u.at = known["id:\(u.id)"] ?? (said[u.text] == 1 ? known["said:\(u.text)"] : nil)
        return .user(u)
    }
}

/// A message this phone sent that the Mac has no copy of: going, waiting for the Mac, or not sent. It stays when the chat is
/// loaded again or cleared, since it is what was typed.
private func unsent(_ item: Item) -> Bool {
    if case let .user(u) = item { u.sending || u.held || u.failed != nil } else { false }
}

/// What claude didn't read in the turn it was sent in starts one of its own, and sits under that turn's end, as the Mac shows it.
private func takeUp(_ v: inout ChatView) {
    let unread = v.unread
    guard !unread.isEmpty else { return }
    let waited = { (item: Item) in if case let .user(u) = item { unread.contains(u.id) } else { false } }
    v.items = v.items.filter { !waited($0) } + v.items.filter(waited)
    v.unread = []
}

/// Claude is at work: what was sent before is in the turn it now runs.
private func atWork(_ v: inout ChatView) {
    if !v.running {
        takeUp(&v)
        v.running = true
    }
}

/// The chat's claude is gone, and with it the turn, a stop of it, and what it hadn't read. Those leave the chat, as on the Mac:
/// what it sends again comes as a new message, and what it puts back in its box was never sent. Web Claude's text and a
/// post-hook (sent by "lantern") stay there, and here.
private func claudeWent(_ v: inout ChatView) {
    let unread = v.unread
    v.items.removeAll { if case let .user(u) = $0 { unread.contains(u.id) && u.sentBy != "web-claude" && u.sentBy != "lantern" } else { false } }
    v.unread = []
    (v.running, v.stopping, v.thinking) = (false, false, false)
}

/// A message told of live (a history's says nothing of turns going): one sent while a turn goes may be read in it, or not.
private func wasSent(_ v: inout ChatView, _ id: String) {
    if v.running { v.unread.append(id) } else { (v.running, v.unread) = (true, []) }
}

private func isClear(_ item: Item) -> Bool {
    if case let .user(u) = item { u.failed == nil && u.text.trimmingCharacters(in: .whitespacesAndNewlines) == "/clear" } else { false }
}

/// A message of this phone's that the Mac hasn't told of. It stays under everything the Mac does tell: the Mac hadn't
/// taken it when it said that. (A new chat's first message is at the top, where it already is.)
private func untold(_ item: Item) -> Bool {
    if case let .user(u) = item { u.id.hasPrefix("local-") && u.sentBy == nil && !u.opening } else { false }
}

/// One event, applied to a chat's view. What the phone has heard late lands where it happened, above what the phone sent
/// meanwhile, so the chat reads as it does opened afresh.
public func applyEvent(_ view: ChatView, _ event: RemoteEvent) -> ChatView {
    var waiting = view.items.filter(untold)
    if waiting.isEmpty { return applyTold(view, event) }
    var heard = view
    heard.items.removeAll(where: untold)
    // The Mac's copy of one of them: it is told of now, so this is its place.
    if case let .userText(e) = event, let cid = clientId(of: e.sentBy), let i = waiting.firstIndex(where: { $0.id == "local-\(cid)" }) {
        heard.items.append(waiting.remove(at: i))
    }
    var next = applyTold(heard, event)
    // Cleared: what was sent and taken goes with the conversation, what the Mac never got stays. A /clear sent from here is
    // what cleared it: the Mac tells of no copy of that one.
    if case .conversationReset = event { waiting = waiting.filter { unsent($0) && !isClear($0) } }
    next.items += waiting
    return next
}

/// An event applied to what the Mac has told of the chat.
private func applyTold(_ view: ChatView, _ event: RemoteEvent) -> ChatView {
    var v = view
    var items = view.items
    switch event {
    case let .userText(e):
        let cid = clientId(of: e.sentBy)
        // One that waited while the last turn ran goes ahead of this one, sent after that turn ended.
        if e.sentBy != nil, !view.running, !view.unread.isEmpty {
            takeUp(&v)
            if let cid, let i = v.items.firstIndex(where: { $0.kind == .user && $0.id == "local-\(cid)" }) { v.items.append(v.items.remove(at: i)) }
            items = v.items
        }
        // The Mac's copy of a message this phone sent takes its place; the first message of a chat this phone started names
        // no client id, and the first one waiting takes it.
        var mine = cid.flatMap { cid in items.firstIndex { $0.kind == .user && $0.id == "local-\(cid)" } }
        if mine == nil {
            mine = items.firstIndex { if case let .user(u) = $0 { u.opening && u.sending } else { false } }
        }
        var item = UserItem(id: cid.map { "local-\($0)" } ?? "u-\(e.at.map(String.init) ?? "")-\(e.text.prefix(40))", text: e.text, at: e.at, sentBy: e.sentBy)
        item.images = max(e.images ?? 0, 0)
        item.record = e.record
        if let mine, case let .user(kept) = items[mine] {
            // An opening message keeps its id, so its row doesn't come in again; the pictures this phone sent are still where it kept them.
            if kept.opening { item.id = kept.id }
            if !kept.thumbs.isEmpty { (item.thumbs, item.places) = (kept.thumbs, kept.places) }
            item.at = item.at ?? kept.at
            item.gone = kept.gone
            v.items[mine] = .user(item)
            v.thinking = true
            if e.sentBy != nil { wasSent(&v, item.id) }
            return v
        }
        // A stop asked for stays until its turn ends: a message sent meanwhile doesn't make that end a failure.
        v.items = upsert(items, .user(item)) { old in
            var told = item
            if case let .user(u) = old { told.at = told.at ?? u.at }
            return .user(told)
        }
        v.thinking = e.sentBy != nil
        if e.sentBy != nil { wasSent(&v, item.id) }
    case .thinking:
        atWork(&v)
        v.thinking = true
    case let .textDelta(e):
        if case let .assistant(a)? = items.first(where: { $0.kind == .assistant && $0.id == e.blockId }), !a.streaming { return view }
        atWork(&v)
        v.thinking = false
        v.items = upsert(items, .assistant(AssistantItem(id: e.blockId, text: e.text, streaming: true))) { old in
            guard case var .assistant(a) = old else { return old }
            a.text += e.text
            return .assistant(a)
        }
    case let .assistantText(e):
        atWork(&v)
        v.thinking = false
        v.items = upsert(items, .assistant(AssistantItem(id: e.blockId, text: e.text, streaming: false, at: e.at))) { old in
            // The card that came ahead of the whole text stays with it. (A finished reply under an id used again is another one.)
            var said = AssistantItem(id: e.blockId, text: e.text, streaming: false, at: e.at)
            if case let .assistant(a) = old, a.streaming || a.text == e.text {
                said.highlights = a.highlights
                said.parts = finished(a.parts)
                said.at = e.at ?? a.at
            }
            return .assistant(said)
        }
    case let .highlights(e):
        // With a reply's first words, and ahead of its whole text: it may be the first of the reply to come.
        if !items.contains(where: { $0.kind == .assistant && $0.id == e.blockId }) {
            atWork(&v)
            v.thinking = false
        }
        v.items = upsert(v.items, .assistant(AssistantItem(id: e.blockId, text: "", streaming: true, highlights: e.card))) { old in
            guard case var .assistant(a) = old else { return old }
            a.highlights = e.card
            return .assistant(a)
        }
    case let .widgets(e):
        // As the card above: it may be the first of the reply to come.
        if !items.contains(where: { $0.kind == .assistant && $0.id == e.blockId }) {
            atWork(&v)
            v.thinking = false
        }
        v.items = upsert(v.items, .assistant(AssistantItem(id: e.blockId, text: "", streaming: true, parts: e.parts))) { old in
            guard case var .assistant(a) = old else { return old }
            // A finished reply that is told its layout again keeps only whole widgets.
            a.parts = a.streaming ? e.parts : finished(e.parts)
            return .assistant(a)
        }
    case let .toolStarted(e):
        atWork(&v)
        v.items = upsert(items, .step(StepItem(id: e.toolUseId, name: e.name, summary: e.summary))) { old in
            guard case var .step(s) = old else { return old }
            s.name = e.name
            s.summary = e.summary
            return .step(s)
        }
    case let .toolFinished(e):
        // Claude reads what was sent meanwhile along with a step's result, one a Stop cut off aside (as the Mac counts it).
        if !view.stopping { v.unread = [] }
        // A step the person's Stop cut short ends with an error result: that is the stop's doing, not the work failing.
        v.items = onStep(items, e.toolUseId) {
            $0.done = true
            $0.isError = e.isError && e.blocked != true && !view.stopping
            $0.blocked = e.isError && e.blocked == true && !view.stopping
        }
    case let .fileEdited(e):
        v.items = onStep(items, e.toolUseId) { s in
            s.edits = s.edits.filter { $0.path != e.path } + [FileEdit(path: e.path, created: e.created, added: e.added, removed: e.removed)]
        }
    case let .testsRan(e):
        v.items = onStep(items, e.toolUseId) { $0.tests = StepTests(passed: e.passed, failed: e.failed, skipped: e.skipped) }
    case .turnStopping:
        // As the Mac counts it: a stop with no turn going (it landed after the end) is nothing to remember.
        v.stopping = view.stopping || view.thinking || items.last?.kind != .turn
    case .compacting:
        atWork(&v)
        v.thinking = false
        // Claude Code says it started as well as the Mac: one line all the same.
        if !items.contains(where: isCompacting) { v.items = items + [.compact(CompactItem(id: compactId(items), state: .running))] }
    case .compacted:
        if items.contains(where: isCompacting) {
            v.items = items.map { isCompacting($0) ? .compact(CompactItem(id: $0.id, state: .done)) : $0 }
        } else {
            // A chat caught up from its history, or one this phone heard only the end of.
            v.items = items + [.compact(CompactItem(id: compactId(items), state: .done))]
        }
    case let .turnDone(e):
        // A turn is named for the message (or post-hook) that began it, so the same end applied twice is one end.
        let base = "turn-\(began(items, hooks: true) ?? "start")"
        var id = base
        var count = 1
        // A message sent mid-turn and not read in it runs as a turn of its own, so two ends come under it. The same end applied
        // again says the same; another one has a reply or a step before it and says something else.
        while let i = items.firstIndex(where: { $0.kind == .turn && $0.id == id }), case let .turn(old) = items[i],
              old.result != e.result || old.durationMs != e.durationMs,
              items[(i + 1)...].contains(where: { $0.kind == .assistant || $0.kind == .step }) {
            count += 1
            id = "\(base)-\(count)"
        }
        var end = TurnItem(id: id, isError: e.isError && !view.stopping, stopped: view.stopping, result: e.result, durationMs: e.durationMs, at: e.at)
        // The same end applied again without its time keeps the one it had.
        if end.at == nil, case let .turn(old)? = items.first(where: { $0.kind == .turn && $0.id == id }) { end.at = old.at }
        v.thinking = false
        v.stopping = false
        v.running = false
        if var context = view.context, let window = e.contextWindow {
            context.window = window
            v.context = context
        }
        // A compaction the turn ended without no longer says it is compacting.
        let settled: [Item] = items.map {
            switch $0 {
            case var .assistant(a) where a.streaming:
                a.streaming = false
                a.parts = finished(a.parts)
                return .assistant(a)
            case let .compact(c) where c.state == .running:
                return .compact(CompactItem(id: c.id, state: .ended))
            default:
                return $0
            }
        }
        v.items = upsert(settled, .turn(end))
    case let .permissionRequested(e):
        v.items = upsert(items, .prompt(PromptItem(id: e.requestId, toolName: e.toolName, input: e.input, state: .open, by: nil))) { $0 }
    case let .permissionWithdrawn(e):
        v.items = mapPrompt(items, e.requestId) { if $0.state == .open { $0.state = .withdrawn } }
    case let .permissionResolved(e):
        v.items = mapPrompt(items, e.requestId) {
            guard $0.state == .open || $0.state == .withdrawn else { return }
            $0.state = e.allow ? .allowed : .denied
            $0.by = e.by
        }
    case let .hookTurn(e):
        let id = "hook-\(began(items, hooks: false) ?? "start")"
        // What waited is taken up as claude's reply ends, before the post-hook is sent.
        takeUp(&v)
        v.items = upsert(v.items, .hook(HookItem(id: id, text: e.text)))
    case let .needsDesktop(e):
        v.items = upsert(items, .desktop(DesktopItem(id: "desktop-\(e.what)", what: e.what)))
    case .sessionStarted, .sessionEnded:
        // A turn's start, or no claude: nothing it was asking can be answered any more, and nothing it ran goes on.
        // A session that ended takes the turn and a stop with it. (Claude starts one at every turn, a stop may already be asked for.)
        if case .sessionEnded = event { claudeWent(&v) }
        v.thinking = false
        // With none going, what claude hadn't read is now a turn of its own: this start is all the Mac says of it.
        if case .sessionStarted = event, !view.running, !view.unread.isEmpty {
            takeUp(&v)
            (v.running, v.thinking) = (true, true)
        }
        v.background = []
        v.items = v.items.map { if case var .prompt(p) = $0, p.state == .open { p.state = .withdrawn; return .prompt(p) } else { return $0 } }
    case let .asleep(e):
        if e.asleep {
            claudeWent(&v)
            v.background = []
        }
    case .conversationReset:
        // What this phone sent that the Mac hasn't got (going, waiting for it, or refused) was never in the conversation.
        v.items = items.filter(unsent)
        v.todos = []
        v.context = nil
        v.hidden = 0
        v.thinking = false
        (v.running, v.unread) = (false, [])
    case let .commands(e):
        // The Mac says none when a claude starts: the one before is gone.
        if e.commands.isEmpty { claudeWent(&v) }
        v.commands = e.commands
    case let .todos(e):
        v.todos = e.items
    case let .context(e):
        v.context = ContextUse(tokens: e.tokens, window: e.window ?? view.context?.window)
    case let .background(e):
        v.background = e.tasks
    case let .shellStarted(e):
        v.items = upsert(items, .shell(ShellItem(id: e.id, command: e.command, output: "", status: .running, code: nil, secret: false))) { $0 }
    case let .shellOutput(e):
        v.items = mapShell(items, e.id) { $0.output = keepEnd($0.output + e.text) }
    case let .shellSecret(e):
        v.items = mapShell(items, e.id) { $0.secret = e.secret }
    case let .shellDone(e):
        v.items = mapShell(items, e.id) {
            $0.status = e.stopped ? .stopped : e.code == 0 ? .done : .failed
            $0.code = e.code
            $0.secret = false
        }
    case .unknown:
        // An event of a kind this app doesn't know (a newer Mac's): left alone, never a blank chat.
        return view
    }
    return v
}

/// A reply's parts once it is over: a widget that never closed is gone, and its words are in the reply's text.
private func finished(_ parts: [ReplyPart]?) -> [ReplyPart]? {
    parts?.filter { $0.widget?.done ?? true }
}

private func applyAll(_ view: ChatView, _ events: [RemoteEvent]) -> ChatView {
    events.reduce(view, applyEvent)
}

/// Prompts that aren't waiting any more leave the home screen's stack.
private func settleWaiting(_ waiting: [Waiting], _ slot: String, _ event: RemoteEvent) -> [Waiting] {
    switch event {
    case let .permissionResolved(e): waiting.filter { !($0.slot == slot && $0.requestId == e.requestId) }
    case let .permissionWithdrawn(e): waiting.filter { !($0.slot == slot && $0.requestId == e.requestId) }
    case .sessionStarted, .sessionEnded: waiting.filter { $0.slot != slot }
    default: waiting
    }
}

/// Keeps when each working chat was first seen working, and forgets the ones that are not working.
private func workingSince(_ before: [String: Int], _ chats: [RemoteChat]) -> [String: Int] {
    var next: [String: Int] = [:]
    for c in chats where c.status == .working { next[c.slot] = before[c.slot] ?? c.activeAt }
    return next
}

private func onStart(_ state: SyncState, _ id: String, _ f: (inout ChatStart) -> Void) -> SyncState {
    guard let i = state.starts.firstIndex(where: { $0.id == id }) else { return state }
    var s = state
    f(&s.starts[i])
    return s
}

/// The phone's picture of its Mac after `action`. Applying anything twice changes nothing: a catch-up (Reset) can overlap with
/// live events, so every item has an id and events at or below a chat's last number are skipped.
public func reduce(_ state: SyncState, _ action: SyncAction) -> SyncState {
    var s = state
    switch action {
    case let .startAdded(start):
        s.starts = state.starts.filter { $0.id != start.id } + [start]
    case let .startMade(id, slot):
        return onStart(state, id) {
            $0.slot = slot
            $0.problem = nil
            $0.queued = []
        }
    case let .startFailed(id, problem):
        return onStart(state, id) { $0.problem = problem }
    case let .startAgain(id):
        return onStart(state, id) { $0.problem = nil }
    case let .startQueued(id, text):
        return onStart(state, id) { $0.queued.append(text) }
    case let .startGone(id):
        s.starts = state.starts.filter { $0.id != id }
    case let .welcome(epoch):
        // Each connection is told the One project afresh: until it is, every project shows.
        s.single = nil
        guard state.epoch != epoch else { return s }
        // Another run of Lantern: its numbers start again. A chat made for a start was the last run's: the start is done with.
        s.epoch = epoch
        s.plan = nil
        s.providerUsage = [:]
        s.starts = state.starts.filter { $0.slot == nil }
        for slot in s.views.keys { s.views[slot]?.seq = 0 }
    case let .waiting(list, observed):
        for (slot, ids) in observed {
            guard var view = s.views[slot] else { continue }
            let pending = Set(list.filter { $0.slot == slot }.map(\.requestId))
            let seen = Set(ids)
            view.items = view.items.map {
                if case var .prompt(p) = $0, p.state == .open, seen.contains(p.id), !pending.contains(p.id) {
                    p.state = .withdrawn
                    return .prompt(p)
                }
                return $0
            }
            s.views[slot] = view
        }
        // The Mac's list is what waits: a prompt it lists is open in its chat. One a race took as withdrawn (the phone asked just
        // before the Mac listed it) opens again, and one the chat never heard of is asked in it, last, where an open prompt goes.
        // Only in a chat the phone has loaded; one it hasn't hears all of it when it is opened.
        for w in list {
            guard var view = s.views[w.slot], view.loaded else { continue }
            if view.items.contains(where: { if case let .prompt(p) = $0 { p.id == w.requestId } else { false } }) {
                view.items = mapPrompt(view.items, w.requestId) { if $0.state == .withdrawn { $0.state = .open } }
            } else {
                view.items.insert(.prompt(PromptItem(id: w.requestId, toolName: w.toolName, input: w.input, state: .open, by: nil)), at: view.items.firstIndex(where: untold) ?? view.items.endIndex)
            }
            s.views[w.slot] = view
        }
        s.waitingLoaded = true
        s.waiting = list.sorted { $0.at < $1.at }
    case let .desk(desk):
        s.desk = desk
    case let .work(work):
        s.work = work
    case let .webCards(cards):
        s.webCards = cards
    case let .sending(slot, cid, text, at, thumbs, opening):
        var view = state.views[slot] ?? ChatView()
        // The Mac told of it already: it went, and is shown as it has it.
        if echoed(view, cid) { return state }
        // A new chat whose first message the Mac has already told of: it is there, and isn't shown twice.
        if opening, view.items.contains(where: { $0.kind == .user && !$0.id.hasPrefix("local-") }) { return state }
        var item = UserItem(id: "local-\(cid)", text: text, at: at, sentBy: nil)
        item.sending = true
        item.images = thumbs.count
        item.thumbs = thumbs
        item.opening = opening
        view.items = upsert(view.items, .user(item))
        s.views[slot] = view
    case let .held(slot, cid, text, at):
        var view = state.views[slot] ?? ChatView()
        if echoed(view, cid) { return state }
        var item = UserItem(id: "local-\(cid)", text: text, at: at, sentBy: nil)
        item.held = true
        view.items = upsert(view.items, .user(item)) { old in
            guard case var .user(u) = old else { return old }
            u.sending = false
            u.failed = nil
            u.stale = false
            u.held = true
            return .user(u)
        }
        s.views[slot] = view
    case let .moved(from, to, cid):
        guard from != to, case let .user(u)? = state.views[from]?.items.first(where: { $0.kind == .user && $0.id == "local-\(cid)" }) else { return state }
        s.views[from]?.items.removeAll { $0.kind == .user && $0.id == u.id }
        var view = state.views[to] ?? ChatView()
        view.items = upsert(view.items, .user(u))
        s.views[to] = view
    case let .sent(slot, cid, since):
        guard let view = state.views[slot], case let .user(u)? = view.items.first(where: { $0.kind == .user && $0.id == "local-\(cid)" }),
              u.sentBy == nil else { return state }
        // The history tells of it with no id (Lantern restarted after taking it, so it took it once): that copy is the message.
        let told = view.items.contains {
            if case let .user(o) = $0 { !o.id.hasPrefix("local-") && o.text == u.text && (o.at ?? 0) >= since - 60000 } else { false }
        }
        if told {
            s.views[slot]?.items.removeAll { $0.kind == .user && $0.id == u.id }
        } else {
            s.views[slot]?.items = mapUser(view.items, u.id) {
                $0.sending = false
                $0.held = false
                $0.failed = nil
            }
        }
    case let .letGo(slot, cid):
        guard state.views[slot] != nil else { return state }
        s.views[slot]?.items.removeAll { $0.kind == .user && $0.id == "local-\(cid)" }
    case let .loadStarted(slot):
        guard state.views[slot]?.loadError != nil else { return state }
        s.views[slot]?.loadError = nil
    case let .loadFailed(slot, why):
        var view = state.views[slot] ?? ChatView()
        view.loadError = why
        s.views[slot] = view
    case let .sendFailed(slot, cid, error, stale):
        guard let view = state.views[slot] else { return state }
        s.views[slot]?.items = mapUser(view.items, "local-\(cid)") {
            $0.sending = false
            $0.held = false
            $0.failed = error
            if stale { $0.stale = true }
        }
    case let .forget(slot):
        // A message that is still going, or didn't go, is kept: it is what was typed, and the Mac has no copy of it.
        guard let view = state.views[slot] else { return state }
        let unsent = view.items.contains { if case let .user(u) = $0 { u.sending || u.held || u.failed != nil } else { false } }
        if unsent { return state }
        s.views[slot] = nil
    case let .answeredWith(slot, requestId, text):
        guard let view = state.views[slot] else { return state }
        s.views[slot]?.items = mapPrompt(view.items, requestId) { $0.answer = text }
    case let .earlier(slot, events, hidden):
        var view = state.views[slot] ?? ChatView()
        let earlier = applyAll(ChatView(), events).items.map { item -> Item in
            // An answered prompt stays answered, whatever the older page says.
            guard case .prompt = item, case let .prompt(current)? = view.items.first(where: { $0.kind == .prompt && $0.id == item.id }), current.state != .open else { return item }
            return .prompt(current)
        }
        view.hidden = hidden
        view.items = keepTimes(earlier, known: knownTimes(view.items, byWords: false)) + view.items.filter { it in !earlier.contains { $0.kind == it.kind && $0.id == it.id } }
        s.views[slot] = view
    case let .threadResolved(slot, resolved):
        s.chats = state.chats.map {
            guard $0.slot == slot else { return $0 }
            var c = $0
            c.resolved = resolved
            return c
        }
    case let .pushed(msg):
        return pushed(state, msg)
    }
    return s
}

private func pushed(_ state: SyncState, _ msg: ServerMessage) -> SyncState {
    var s = state
    switch msg {
    case let .chats(m):
        s.chatsLoaded = true
        s.chats = m.chats
        s.chatsEpoch = state.epoch
        s.workingSince = workingSince(state.workingSince, m.chats)
        // A start whose chat is listed is that chat now.
        s.starts = state.starts.filter { start in start.slot.map { slot in !m.chats.contains { $0.slot == slot } } ?? true }
    case let .desk(m):
        s.desk = m.desk
    case let .work(m):
        s.work = m.work
    case let .webCards(m):
        s.webCards = m.cards
    case let .single(m):
        s.single = m.single
    case let .providerUsage(m):
        s.providerUsage = Dictionary(m.usage.map { ($0.provider, $0) }, uniquingKeysWith: { $1 })
    case let .plan(m):
        s.plan = PlanUsage(updatedAt: m.updatedAt, used: m.used, resetsAt: m.resetsAt, status: m.status, week: m.weekUsed.map { .init(used: $0, resetsAt: m.weekResetsAt) }, accounts: m.accounts ?? [],
                           defaultUnseen: m.defaultUnseen ?? false)
    case let .event(m):
        let view = state.views[m.slot] ?? ChatView()
        s.waiting = settleWaiting(state.waiting, m.slot, m.event)
        guard m.seq > view.seq else { return s }
        var next = applyEvent(view, m.event)
        next.seq = m.seq
        s.views[m.slot] = next
    case let .reset(m):
        let view = state.views[m.slot] ?? ChatView()
        // Page 0 starts the chat over, keeping only messages this phone sent that the Mac hasn't echoed yet, or that didn't go.
        var base = view
        if m.page == 0 {
            base = ChatView()
            base.commands = view.commands
            base.items = view.items.filter(unsent)
            var photos = view.resetting ? view.photos ?? [:] : [:]
            // (Only whole sets: what is kept says which is which of the others, and puts them back.)
            for case let .user(u) in view.items where !u.thumbs.isEmpty && u.places == nil { photos[u.id] = u.thumbs }
            base.photos = photos.isEmpty ? nil : photos
            let times = (view.resetting ? view.times ?? [:] : [:]).merging(knownTimes(view.items, byWords: true)) { $1 }
            base.times = times.isEmpty ? nil : times
        }
        var next = applyAll(base, m.events)
        // What the Mac hasn't got from this phone was written after what it has: it stays at the end, under the history.
        next.items = next.items.filter { !unsent($0) } + next.items.filter(unsent)
        if let photos = next.photos {
            next.items = next.items.map { item in
                guard case var .user(u) = item, u.thumbs.isEmpty, let kept = photos[u.id] else { return item }
                u.thumbs = kept
                return .user(u)
            }
            if m.done { next.photos = nil }
        }
        if let times = next.times {
            // By words only once the whole chat is here: until then there may be another message that says the same.
            next.items = keepTimes(next.items, known: times, byWords: m.done)
            if m.done { next.times = nil }
        }
        next.seq = m.seq
        next.hidden = m.hidden
        next.resetting = !m.done
        next.resetSeq = m.done ? nil : m.seq
        // A chat this phone already followed, started over because it was away too long: say how much it missed.
        next.caughtUp = m.page == 0 ? (view.seq > 0 && m.seq > view.seq ? m.seq - view.seq : 0) : view.caughtUp
        next.loaded = true
        next.loadError = nil
        s.views[m.slot] = next
    case .welcome, .response, .unknown:
        // A message of a kind this app doesn't know (a newer Mac's): left alone.
        return state
    }
    return s
}
