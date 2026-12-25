import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// What to decide, and whether it came from Home's Review (then, once it is answered, the next thing waiting takes its place).
struct DecideRequest: Identifiable, Equatable {
    let slot: String
    let requestId: String
    var queue = false
    var id: String { requestId }
}

/// One decision on its own: which chat asks, what it asks (the command in its well, the change as a diff, a question's options),
/// a swipe to allow and Deny under it. Once answered it says so and goes by itself; from Home's Review, the next thing waiting
/// follows in its place, with how many more wait.
struct DecideSheet: View {
    @Binding var request: DecideRequest?
    let current: DecideRequest
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var outcome: DecideOutcome = .none
    @State private var kept: Waiting?
    @State private var note = ""
    @State private var telling = false
    /// Answers that didn't go: each brings a fresh swipe back.
    @State private var tries = 0
    @State private var gaveUp = false
    /// Each "Try again" restarts the wait; the id keeps an old timer from ending a new try.
    @State private var attempt = 0

    var body: some View {
        let state = model.sync.state
        let live = state.waiting.first { $0.requestId == current.requestId }
        let asked = live ?? kept
        let others = current.queue ? state.waiting.filter { $0.requestId != current.requestId } : []
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let asked {
                        content(asked, others: others.count)
                    } else {
                        switch unansweredStance(loaded: state.waitingLoaded, gaveUp: gaveUp) {
                        case .listening:
                            ProgressView().frame(maxWidth: .infinity).padding(.top, 40).tint(theme.muted)
                        case .answered:
                            VStack(alignment: .leading, spacing: 8) {
                                Text("This was answered already").font(.lantern(.heading)).foregroundStyle(theme.ink)
                                Text("It isn't waiting on you any more.").font(.lantern(.callout)).foregroundStyle(theme.muted)
                            }
                        case .silent:
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Your Mac hasn't answered yet").font(.lantern(.heading)).foregroundStyle(theme.ink)
                                Text("This may still be waiting on you.").font(.lantern(.callout)).foregroundStyle(theme.muted)
                                Button {
                                    retry()
                                } label: {
                                    Text("Try again")
                                        .font(.lantern(.callout).weight(.semibold))
                                        .foregroundStyle(theme.accentInk)
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .contentShape(Rectangle())
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .animation(.calm(.smooth(duration: 0.3)), value: outcome)
            }
            .scrollBounceBehavior(.basedOnSize)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { heading(asked) }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Later") { request = nil }
                        .accessibilityHint("The decision keeps waiting")
                }
            }
        }
        // Versions of a screen need the whole height; everything else opens half way.
        .presentationDetents(asked?.toolName == variationsTool || asked?.toolName == knobsTool ? [.large] : [.medium, .large])
        .onAppear { kept = live }
        .onChange(of: live) { _, now in
            if let now { kept = now }
        }
        // Once the Mac no longer lists it, it is answered, whatever this sheet last heard.
        .onChange(of: live == nil && kept != nil) { _, gone in
            if gone { outcome = outcomeWhenGone(outcome) }
        }
        .task(id: outcome) {
            guard let wait = closeAfter(outcome) else { return }
            try? await Task.sleep(for: wait)
            guard !Task.isCancelled else { return }
            leave()
        }
        .task(id: attempt) {
            // Opened before the phone knows what waits: the Mac gets a few seconds to say, then it offers to try again.
            try? await Task.sleep(for: .seconds(8))
            guard !Task.isCancelled else { return }
            gaveUp = true
        }
    }

    private func retry() {
        gaveUp = false
        attempt += 1
        Task { await model.sync.refreshWaiting() }
    }

    private func heading(_ asked: Waiting?) -> some View {
        let chat = model.sync.state.chats.first { $0.slot == current.slot }
        let title = chat?.title ?? asked?.chatTitle ?? "A chat"
        return VStack(spacing: 0) {
            Text(title).font(.lantern(.body).weight(.semibold)).foregroundStyle(theme.ink).lineLimit(1)
            if let project = chat?.project {
                Text(project).font(.lantern(.caption)).foregroundStyle(theme.muted).lineLimit(1)
            }
        }
    }

    @ViewBuilder
    private func content(_ asked: Waiting, others: Int) -> some View {
        if asked.toolName == variationsTool {
            variationsContent(asked, others: others)
        } else if asked.toolName == knobsTool {
            knobsContent(asked, others: others)
        } else {
            plainContent(asked, others: others)
        }
    }

    /// Claude's versions of a screen: swiped through, pointed at and answered with a choice (never an Allow or a Deny).
    @ViewBuilder
    private func variationsContent(_ asked: Waiting, others: Int) -> some View {
        let base = promptView(asked.toolName, asked.input)
        let now = Int(Date().timeIntervalSince1970 * 1000)
        VStack(alignment: .leading, spacing: 6) {
            Text(base.tag.uppercased())
                .font(.lantern(.caption).weight(.bold))
                .tracking(0.6)
                .foregroundStyle(theme.accentInk)
            Text(base.title)
                .font(.lantern(.title))
                .foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .copies([("Copy", base.title), ("Copy Card", cardText(asked.toolName, asked.input, chatProvider: providerAsking(model.sync.state, asked.requestId)))], margin: 10)
            Text("Waiting \(ago(asked.at, now: now))").font(.lantern(.footnote)).foregroundStyle(theme.muted)
        }
        if let view = variationsOf(asked.input) {
            if outcome.isOpen {
                VariationsForm(slot: current.slot, requestId: current.requestId, view: view, sending: outcome == .sending) { message, words in
                    answerCard(message, words: words)
                }
            }
        } else {
            Label("This card couldn't be read. Answer it on your Mac.", systemImage: "exclamationmark.triangle.fill")
                .font(.lantern(.callout))
                .foregroundStyle(theme.del)
        }
        status
        if !outcome.isOpen {
            Button(others > 0 ? "Next" : "Done") { leave() }
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.accentInk)
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        if outcome.isOpen, let more = moreWaitingWords(others) {
            Text(more).font(.lantern(.footnote)).foregroundStyle(theme.faint).frame(maxWidth: .infinity)
        }
    }

    /// A running app's knobs: turned live, then kept (answered with a choice) or put back (the card closed, the app as it was).
    @ViewBuilder
    private func knobsContent(_ asked: Waiting, others: Int) -> some View {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        VStack(alignment: .leading, spacing: 6) {
            Text("ANIMATION")
                .font(.lantern(.caption).weight(.bold))
                .tracking(0.6)
                .foregroundStyle(theme.accentInk)
            let title = knobsOf(asked.input)?.title ?? promptView(asked.toolName, asked.input).title
            Text(title)
                .font(.lantern(.title))
                .foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .copies([("Copy", title), ("Copy Card", cardText(asked.toolName, asked.input, chatProvider: providerAsking(model.sync.state, asked.requestId)))], margin: 10)
            Text("Waiting \(ago(asked.at, now: now))").font(.lantern(.footnote)).foregroundStyle(theme.muted)
        }
        if let view = knobsOf(asked.input) {
            if outcome.isOpen {
                KnobsForm(slot: current.slot, requestId: current.requestId, view: view, sending: outcome == .sending, send: { message, words in
                    answerCard(message, words: words)
                }, putBack: {
                    answer(false, answers: nil, swiped: false)
                })
            }
        } else {
            Label("This card couldn't be read. Answer it on your Mac.", systemImage: "exclamationmark.triangle.fill")
                .font(.lantern(.callout))
                .foregroundStyle(theme.del)
        }
        status
        if !outcome.isOpen {
            Button(others > 0 ? "Next" : "Done") { leave() }
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.accentInk)
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        if outcome.isOpen, let more = moreWaitingWords(others) {
            Text(more).font(.lantern(.footnote)).foregroundStyle(theme.faint).frame(maxWidth: .infinity)
        }
    }

    private func answerCard(_ message: String, words: String) {
        guard outcome != .sending else { return }
        outcome = .sending
        Task {
            do {
                #if DEBUG
                    if Fixture.requested != nil {
                        try await Task.sleep(for: .milliseconds(300))
                        outcome = outcomeWhenAnswered(outcome, allowed: true, swiped: false)
                        return
                    }
                #endif
                try await model.sync.answerCard(current.slot, requestId: current.requestId, message: message, words: words)
                outcome = outcomeWhenAnswered(outcome, allowed: true, swiped: false)
            } catch {
                outcome = outcomeWhenFailed(outcome, error.localizedDescription)
            }
        }
    }

    @ViewBuilder
    private func plainContent(_ asked: Waiting, others: Int) -> some View {
        let base = promptView(asked.toolName, asked.input)
        let approval = approvalOf(asked.toolName, asked.input)
        let preview = base.kind == .allow && approval == nil ? diffPreviewOf(asked.toolName, asked.input) : nil
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let card = cardText(asked.toolName, asked.input, chatProvider: providerAsking(model.sync.state, asked.requestId))
        let title = base.kind == .question ? (base.questions.count > 1 ? "Claude has questions" : "Claude has a question") : base.title

        VStack(alignment: .leading, spacing: 6) {
            // A question's own header names it under the title, so it gets no tag of its own here.
            if base.kind != .question {
                Text(base.tag.uppercased())
                    .font(.lantern(.caption).weight(.bold))
                    .tracking(0.6)
                    .foregroundStyle(theme.accentInk)
            }
            Text(title)
                .font(.lantern(.title))
                .foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .copies([("Copy", base.kind == .question ? "" : title), ("Copy Card", card)], margin: 10)
            Text("Waiting \(ago(asked.at, now: now))").font(.lantern(.footnote)).foregroundStyle(theme.muted)
        }

        if base.kind == .question {
            if outcome.isOpen {
                QuestionForm(questions: base.questions, sending: outcome == .sending) { answers in
                    answer(true, answers: answers, swiped: false)
                }
            }
        } else {
            if let preview {
                PreviewView(preview: preview)
            } else if let approval, !approval.why.isEmpty {
                CommandWell(text: approval.why, lines: nil, card: card)
            } else if let detail = base.detail {
                CommandWell(text: detail, command: base.tag == "Run a command", lines: nil, card: card)
            }
            if outcome.isOpen, telling || approval != nil {
                TextField(approval != nil ? "Add a note for Claude (optional)" : "Tell Claude why", text: $note, axis: .vertical)
                    .font(.lantern(.callout))
                    .lineLimit(1 ... 5)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(note.isEmpty ? theme.line : theme.accent, lineWidth: note.isEmpty ? 0.5 : 1.5))
            }
        }

        status

        if base.kind != .question, outcome.isOpen || outcome == .done(allowed: true, swiped: true) {
            VStack(spacing: 6) {
                SwipeToAllow(label: approval != nil ? "Swipe to approve" : "Swipe to allow", doneLabel: approval != nil ? "Approved" : "Allowed") {
                    answer(true, answers: nil, swiped: true)
                }
                .id(tries)
                if outcome.isOpen {
                    HStack(spacing: 18) {
                        QuietAction(label: approval != nil ? "Don't approve" : telling && !note.isEmpty ? "Deny and tell" : "Deny", disabled: outcome == .sending) {
                            answer(false, answers: nil, swiped: false)
                        }
                        if approval == nil, !telling {
                            QuietAction(label: "Deny and say why", disabled: outcome == .sending) {
                                withAnimation(.calm(.smooth(duration: 0.3))) { telling = true }
                            }
                        }
                    }
                }
            }
        } else if !outcome.isOpen, others > 0 || base.kind == .question {
            Button(others > 0 ? "Next" : "Done") { leave() }
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.accentInk)
                .frame(maxWidth: .infinity, minHeight: 44)
        }

        if outcome.isOpen, let more = moreWaitingWords(others) {
            Text(more).font(.lantern(.footnote)).foregroundStyle(theme.faint).frame(maxWidth: .infinity)
        }
    }

    @ViewBuilder
    private var status: some View {
        switch outcome {
        case let .failed(why):
            Label(why, systemImage: "exclamationmark.triangle.fill")
                .font(.lantern(.callout))
                .foregroundStyle(theme.del)
        case let .done(allowed, swiped) where !swiped:
            Label(allowed ? "Answer sent" : kept?.toolName == knobsTool ? "Put back" : "Denied", systemImage: allowed ? "checkmark.circle.fill" : "xmark.circle.fill")
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(allowed ? theme.done : theme.ink2)
        case let .elsewhere(ours):
            Label(ours ? "Answer sent" : "Answered on your Mac", systemImage: "checkmark.circle.fill")
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.done)
        default:
            EmptyView()
        }
    }

    private func answer(_ allow: Bool, answers: [(String, String)]?, swiped: Bool) {
        guard outcome != .sending else { return }
        outcome = .sending
        let said = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let approval = kept.flatMap { approvalOf($0.toolName, $0.input) }
        // A note goes with a denial (why), and with an approval either way, as on the Mac's card.
        let message = !said.isEmpty && (approval != nil || !allow) ? said : nil
        Task {
            do {
                #if DEBUG
                    if Fixture.requested != nil {
                        try await Task.sleep(for: .milliseconds(300))
                        outcome = outcomeWhenAnswered(outcome, allowed: allow, swiped: swiped)
                        return
                    }
                #endif
                try await model.sync.answer(current.slot, requestId: current.requestId, allow: allow, answers: answers, message: message)
                outcome = outcomeWhenAnswered(outcome, allowed: allow, swiped: swiped)
            } catch {
                tries += 1
                outcome = outcomeWhenFailed(outcome, error.localizedDescription)
            }
        }
    }

    /// Done with this one: in a queue, the oldest other thing waiting takes its place; else the sheet goes.
    private func leave() {
        if current.queue, let next = nextWaiting(model.sync.state.waiting, after: current.requestId) {
            request = DecideRequest(slot: next.slot, requestId: next.requestId, queue: true)
        } else {
            request = nil
        }
    }
}
