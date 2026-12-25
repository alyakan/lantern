import LanternStore
import LanternView
import SwiftUI

/// Home's Needs you card: the oldest thing waiting, large. Which project and chat, what it asks (a command set as code), and
/// the answer right there: an approval is swiped to allow or denied on the card, a question opens its sheet with Answer. A tap
/// on the words opens the whole of it; how many more wait sits at the foot and goes through them.
struct NeedsYouHero: View {
    let hero: Hero
    /// Told when the swipe's answer is being sent, so the screen can keep this card up while the check plays (see `hold`).
    var allowed: () -> Void = {}
    /// Told when that answer didn't go: the card is the live one again, with its swipe back.
    var failed: () -> Void = {}
    /// Opens what waits in its sheet: this one, or (`queue`) everything, the oldest first.
    let open: (_ queue: Bool) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var sending = false
    @State private var problem: String?
    /// Answers that didn't go: each brings a fresh swipe back.
    @State private var tries = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button { open(false) } label: { words }
                .buttonStyle(.plain)
                .accessibilityHint("Opens all of it")
                // Touch and hold copies what it asks, whole (the card cuts it short), and opens and answers nothing.
                .copies([("Copy", hero.code ?? ""), ("Copy Card", card)], margin: 10)
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.del)
            }
            if hero.allows {
                VStack(spacing: 2) {
                    SwipeToAllow(label: hero.note != nil ? "Swipe to approve" : "Swipe to allow", doneLabel: hero.note != nil ? "Approved" : "Allowed", compact: true) {
                        answer(true)
                    }
                    .id(tries)
                    QuietAction(label: "Deny", disabled: sending) { answer(false) }
                }
            } else {
                Button { open(false) } label: {
                    Text("Answer")
                        .font(.lantern(.body).weight(.bold))
                        .foregroundStyle(theme.onAccent)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(theme.accent, in: Capsule())
                }
                .buttonStyle(.plain)
            }
            if let more = hero.more {
                Button { open(true) } label: {
                    Text(more)
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.muted)
                        // 44 pt tap area without growing the card: the shape is set at 44 pt, then the extra height
                        // is pulled back as padding.
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .padding(.vertical, -10)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Goes through what waits, the oldest first")
            }
        }
        .padding(18)
        .background(
            LinearGradient(colors: [theme.accentSoft, theme.surface], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.75)),
            in: RoundedRectangle(cornerRadius: 26, style: .continuous)
        )
        .animation(.calm(.smooth(duration: 0.25)), value: problem)
    }

    /// What waits, as plain text ("" once the Mac has stopped listing it: the card is only showing its check).
    private var card: String {
        model.sync.state.waiting.first { $0.requestId == hero.requestId }.map { cardText($0.toolName, $0.input, chatProvider: providerAsking(model.sync.state, $0.requestId)) } ?? ""
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(hero.kicker)
                .font(.system(size: 13, weight: .bold))
                .tracking(0.6)
                .textCase(.uppercase)
                .foregroundStyle(theme.accentInk)
                .lineLimit(1)
            Text(hero.title)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(theme.ink)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
            if let thread = hero.thread {
                // A thread: which chat it belongs to, since its own name says little alone.
                HStack(spacing: 6) {
                    Image(systemName: "square.stack")
                        .font(.system(size: 12, weight: .semibold))
                    Text(thread)
                        .font(.lantern(.footnote).weight(.semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(theme.muted)
            }
            Text(hero.ask)
                .font(.lantern(.body))
                .foregroundStyle(theme.ink2)
                .lineLimit(4)
                .fixedSize(horizontal: false, vertical: true)
            if let code = hero.code {
                Text(code)
                    .font(.system(.callout, design: .monospaced))
                    .foregroundStyle(theme.ink)
                    .lineLimit(3)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(theme.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            if let note = hero.note {
                Text(note)
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.muted)
                    .lineLimit(3)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Keeps `hero` in `held` for `answerHold` from a swipe, whatever the Mac's list does meanwhile: the card is replaced the
    /// moment the Mac stops listing the ask, which is usually before the swipe has closed to a check. The screen shows
    /// `held.shown(the card its list gives)`.
    @MainActor
    static func hold(_ hero: Hero, waiting: Set<String>, in held: Binding<HeroHold>, reduceMotion: Bool) {
        let token = held.wrappedValue.begin(hero, waiting: waiting)
        Task {
            try? await Task.sleep(for: answerHold(reduceMotion: reduceMotion))
            held.wrappedValue.end(token)
        }
    }

    private func answer(_ allow: Bool) {
        guard !sending else { return }
        sending = true
        problem = nil
        if allow { allowed() }
        Task {
            defer { sending = false }
            do {
                #if DEBUG
                    if Fixture.requested != nil {
                        // The fixture's Mac stops listing it at once, as the real one does, well before the check has played.
                        try await Task.sleep(for: .milliseconds(120))
                        model.sync.apply(.waiting(model.sync.state.waiting.filter { $0.requestId != hero.requestId }, observed: [:]))
                        return
                    }
                #endif
                // Once the Mac has it, it stops listing it and the next thing waiting takes this card's place.
                try await model.sync.answer(hero.slot, requestId: hero.requestId, allow: allow, answers: nil, message: nil)
            } catch {
                failed()
                tries += 1
                problem = error.localizedDescription
            }
        }
    }
}

/// The card just swiped to allow, kept while its check plays. Each hold has a token, so the timer of an earlier one (its answer
/// failed, and the swipe was made again) can't end a later one early.
struct HeroHold {
    private(set) var hero: Hero?
    private var token = 0
    /// The request ids waiting when it began: a card among them was queued behind this one and waits for the hold to end.
    private var known: Set<String> = []

    mutating func begin(_ hero: Hero, waiting: Set<String>) -> Int {
        token += 1
        self.hero = hero
        known = waiting
        return token
    }

    /// The hold's time is up (a later hold's is not).
    mutating func end(_ token: Int) {
        if token == self.token { hero = nil }
    }

    /// The answer for `requestId` didn't go: its hold ends, so the live card is shown again. A late failure of an earlier
    /// card's answer leaves a later hold (another card, swiped since) alone.
    mutating func clear(ifFor requestId: String) {
        guard hero?.requestId == requestId else { return }
        token += 1
        hero = nil
    }

    /// The card now on screen is `requestId`: if a hold is on another card, an ask that wasn't waiting has taken over from it,
    /// and that card is not to come back when this one goes.
    mutating func drop(unless requestId: String) {
        guard let hero, hero.requestId != requestId else { return }
        token += 1
        self.hero = nil
    }

    /// What the screen shows: the held card, unless an ask that wasn't waiting when it began has come (it takes over at once);
    /// else `fresh`.
    func shown(_ fresh: Hero?) -> Hero? {
        guard let hero else { return fresh }
        if let fresh, fresh.requestId != hero.requestId, !known.contains(fresh.requestId) { return fresh }
        return hero
    }
}
