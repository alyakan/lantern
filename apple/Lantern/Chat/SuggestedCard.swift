import LanternStore
import LanternView
import SwiftUI

/// Over a coordinator's threads line: the threads it suggested, each with what it is for and a Start and a Dismiss. Nothing
/// starts until the user says so. Nothing is drawn when none waits (or on a Mac that can't start them). A started row says so
/// and the card folds away toward the threads under it; a dismissed one just fades.
struct SuggestedCard: View {
    let slot: String
    /// In the Threads sheet's Suggested tab: every suggestion, with no frame of its own around the list.
    var inSheet = false
    /// The Threads sheet keeps the rows itself, so that its tab stays while the last one leaves.
    var held: Binding<SuggestionShelf?>?
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceSetting
    @State private var own: SuggestionShelf?
    /// How far down the window the card ends: what it may take of the room above that.
    @State private var bottom: CGFloat = 0
    /// The rows reach past their limit and aren't at the end: their foot fades to say so.
    @State private var below = false
    @AccessibilityFocusState private var focus: String?

    /// Past this many the rest wait: starting or dismissing one brings the next up.
    private static let shown = 3
    /// How long "Started" is up before the row goes.
    private static let tick: Duration = .milliseconds(700)
    /// A row is gone before the rest have moved into its place.
    private static let rowFade = AnyTransition.asymmetric(insertion: .opacity, removal: .opacity.animation(.easeOut(duration: 0.1)))

    private var kept: Binding<SuggestionShelf?> { held ?? $own }
    private var reduce: Bool { Motion.reduced(reduceSetting) }

    var body: some View {
        let listed = suggestionsOf(model.sync.state.chats, lead: slot)
        let shelf = kept.wrappedValue ?? SuggestionShelf(listed)
        let rows = allowed ? shelf.rows : []
        // Always here, rows or none, so what comes and goes has something to come into and leave from.
        VStack(spacing: 0) {
            Color.clear.frame(height: 0)
            if !rows.isEmpty {
                if inSheet {
                    sheetList(rows)
                        .transition(.opacity)
                } else {
                    card(rows)
                        // Started: it goes down into the threads under it. Otherwise (and with Reduce Motion) it only fades.
                        .transition(reduce || !rows.contains { $0.choice == .start } ? .opacity
                            : .asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .move(edge: .bottom).combined(with: .opacity).combined(with: .scale(scale: 0.96, anchor: .bottom))))
                }
            }
        }
        .clipped()
        // Steadied, or at some text sizes this never settles (see `steadyPoints`).
        .onGeometryChange(for: CGFloat.self) { CGFloat(steadyPoints($0.frame(in: .global).maxY)) } action: { bottom = $0 }
        // Every change to the list is made in an animation from here, so the chat around the card moves with it. What the card
        // opens with is just there.
        .onChange(of: listed, initial: true) { old, now in
            guard var next = kept.wrappedValue else { return kept.wrappedValue = SuggestionShelf(now) }
            next.listed(now)
            if old == now { kept.wrappedValue = next } else { withAnimation(motion) { kept.wrappedValue = next } }
        }
        .sensoryFeedback(.success, trigger: shelf.rows.count { $0.phase == .started }) { old, new in new > old }
        #if DEBUG
            // A fixture that presses for us (a simulator can't), so the move can be filmed.
            .task {
                if Fixture.requested != nil, Fixture.at?.hasSuffix("long-open") == true, !inSheet {
                    try? await Task.sleep(for: .seconds(1))
                    withAnimation(motion) { kept.wrappedValue?.toggle("s1") }
                }
                // Only under `-fixture`: on a real Mac a press would start a real thread.
                let at = Fixture.requested == nil ? "" : Fixture.at ?? ""
                guard at.hasPrefix("coordinatorpress") ? !inSheet : at == "coordinator-suggested-press" && inSheet, at != "coordinatorpress-arrive" else { return }
                try? await Task.sleep(for: .seconds(3))
                if let first = suggestionsOf(model.sync.state.chats, lead: slot).first { act(first.id, at.hasSuffix("-dismiss") ? .dismiss : .start) }
            }
        #endif
    }

    private var motion: Animation { reduce ? .easeInOut(duration: 0.2) : .smooth(duration: 0.3) }

    /// In the sheet: a quiet lede, then a card for each, as the threads are.
    private func sheetList(_ rows: [SuggestionShelf.Row]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Start the ones you want; nothing runs until you do.")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.ink2)
                .padding(.horizontal, 4)
            ForEach(rows) { r in
                row(r, of: rows)
                    .padding(.leading, 14)
                    .padding(.trailing, 14)
                    .padding(.vertical, 12)
                    .background(theme.raised, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .transition(Self.rowFade)
            }
            refusal
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Suggested threads")
    }

    private func card(_ rows: [SuggestionShelf.Row]) -> some View {
        let list = Array(rows.prefix(Self.shown))
        return VStack(alignment: .leading, spacing: 10) {
            Text("Suggested · start when you want")
                .font(.system(size: 12, weight: .bold))
                .tracking(0.5)
                .textCase(.uppercase)
                .foregroundStyle(theme.accentInk)
            // Long reasons, many open rows or large type: the rows scroll inside the card, which never takes the whole chat.
            CappedHeight(limit: suggestionRowsLimit(cardBottom: Double(bottom)).map { CGFloat($0) }) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(list) { r in
                            // The line above a row is its own, so it leaves with it.
                            VStack(alignment: .leading, spacing: 10) {
                                if r.id != list.first?.id { Rectangle().fill(theme.line).frame(height: 0.5) }
                                row(r, of: rows)
                            }
                            .transition(Self.rowFade)
                        }
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .onScrollGeometryChange(for: Bool.self) { $0.contentSize.height - $0.visibleRect.maxY > 1 } action: { below = $1 }
                .mask {
                    VStack(spacing: 0) {
                        Color.black
                        LinearGradient(colors: [.black, below ? .clear : .black], startPoint: .top, endPoint: .bottom)
                            .frame(height: 20)
                    }
                }
            }
            // Clipped, so a row on its way out is never drawn over the heading that comes down on it.
            .clipped()
            if rows.count > list.count {
                Text("\(rows.count - list.count) more waiting")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.faint)
                    .contentTransition(.numericText())
            }
            refusal
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.accent.opacity(0.55), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Suggested threads")
    }

    @ViewBuilder private var refusal: some View {
        if let problem = kept.wrappedValue?.problem {
            Label(problem, systemImage: "exclamationmark.triangle.fill")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.del)
                .transition(.opacity)
        }
    }

    private var allowed: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasCoordinator
    }

    private func row(_ r: SuggestionShelf.Row, of rows: [SuggestionShelf.Row]) -> some View {
        let s = r.suggestion
        let busy = rows.contains { $0.phase == .pressed }
        let starting = r.choice == .start
        return SuggestionRow(name: s.name, why: s.why, whole: inSheet, open: r.open, toggle: {
            withAnimation(motion) { kept.wrappedValue?.toggle(s.id) }
        }) {
            Button { act(s.id, .dismiss) } label: {
                Text("Dismiss")
                    .font(.lantern(.footnote).weight(.semibold))
                    .foregroundStyle(theme.muted)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .opacity(starting ? 0 : 1)
            // The pressed row answers at full strength; the others wait for the Mac.
            .disabled(busy && r.phase == .resting)
            .allowsHitTesting(r.phase == .resting)
            Button { act(s.id, .start) } label: { startLabel(r).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .disabled(busy && r.phase == .resting)
                .allowsHitTesting(r.phase == .resting)
        }
        .opacity(r.choice == .dismiss ? 0.45 : 1)
        .animation(.calm(.smooth(duration: 0.2)), value: r.phase)
        .accessibilityElement(children: .combine)
        .accessibilityFocused($focus, equals: s.id)
    }

    /// Start, then a spinner while the Mac is asked, then Started: one width through all three, so the reason never rewraps.
    private func startLabel(_ r: SuggestionShelf.Row) -> some View {
        let asked = r.choice == .start && r.phase == .pressed
        let started = r.phase == .started
        return ZStack {
            Label("Started", systemImage: "checkmark")
                .labelIconToTitleSpacing(4)
                .foregroundStyle(theme.done)
                .opacity(started ? 1 : 0)
                .accessibilityHidden(!started)
            Text("Start")
                .foregroundStyle(inSheet ? theme.onAccent : theme.ink)
                .opacity(asked || started ? 0 : 1)
                .accessibilityHidden(asked || started)
            if asked {
                ProgressView()
                    .controlSize(.small)
                    .tint(inSheet ? theme.onAccent : theme.ink)
                    .accessibilityLabel("Starting")
            }
        }
        .font(.lantern(.footnote).weight(.bold))
        .padding(.horizontal, 12)
        .frame(minHeight: 34)
        .background(started ? Color.clear : inSheet ? theme.accent : theme.raised, in: Capsule())
        .frame(minHeight: 44)
    }

    private func act(_ id: String, _ choice: SuggestionShelf.Choice) {
        var next = kept.wrappedValue ?? SuggestionShelf(suggestionsOf(model.sync.state.chats, lead: slot))
        guard next.press(id, choice) else { return }
        // The last refusal's line closes rather than blinking out.
        withAnimation(motion) { kept.wrappedValue = next }
        Task {
            do {
                try await ask(id, choice)
                handOnFocus(from: id, leaving: choice == .dismiss)
                withAnimation(motion) { kept.wrappedValue?.answered(id) }
                AccessibilityNotification.Announcement(choice == .start ? "Started" : "Dismissed").post()
                guard choice == .start else { return }
                try? await Task.sleep(for: Self.tick)
                handOnFocus(from: id, leaving: true)
                withAnimation(motion) { kept.wrappedValue?.finish(id) }
            } catch {
                withAnimation(motion) { kept.wrappedValue?.refused(id, error.localizedDescription) }
                // A refused one the Mac never lists again was answered there.
                try? await Task.sleep(for: .seconds(4))
                withAnimation(motion) { kept.wrappedValue?.lapse(id, suggestionsOf(model.sync.state.chats, lead: slot)) }
            }
        }
    }

    /// VoiceOver on a row that is about to go moves to the next one.
    private func handOnFocus(from id: String, leaving: Bool) {
        guard leaving, focus == id, let next = kept.wrappedValue?.rows.first(where: { $0.id != id }) else { return }
        focus = next.id
    }

    private func ask(_ id: String, _ choice: SuggestionShelf.Choice) async throws {
        #if DEBUG
            if Fixture.requested != nil { return try await Fixture.answerSuggestion(model, slot, id, start: choice == .start) }
        #endif
        switch choice {
        case .start: _ = try await model.sync.startSuggested(slot, id)
        case .dismiss: try await model.sync.dismissSuggested(slot, id)
        }
    }
}

/// A suggested thread: its name and what it is for, the full width of the card, and its two answers on a line under them.
/// At rest each of the two is cut at two lines; a cut one says so, and a tap on the words shows all of it.
private struct SuggestionRow<Answers: View>: View {
    let name: String
    let why: String
    /// There is room: nothing is cut and nothing opens (the Threads sheet).
    let whole: Bool
    let open: Bool
    let toggle: () -> Void
    @ViewBuilder let answers: Answers
    @Environment(\.theme) private var theme
    @State private var short: CGFloat = 0
    @State private var full: CGFloat = 0

    private var cut: Bool { !whole && full > short + 0.5 }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            words(lines: whole || open ? nil : 2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                // Both ways of showing them, unseen, at this width: whether two lines of each is all there is to read.
                .background(alignment: .topLeading) {
                    if !whole {
                        ZStack(alignment: .topLeading) {
                            words(lines: 2).fixedSize(horizontal: false, vertical: true)
                                .onGeometryChange(for: CGFloat.self) { CGFloat(steadyPoints($0.size.height)) } action: { short = $0 }
                            words(lines: nil).fixedSize(horizontal: false, vertical: true)
                                .onGeometryChange(for: CGFloat.self) { CGFloat(steadyPoints($0.size.height)) } action: { full = $0 }
                        }
                        .hidden()
                        .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture { if cut { toggle() } }
            // Side by side; at sizes where they don't fit, one under the other.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) {
                    more
                    Spacer(minLength: 4)
                    answers
                }
                VStack(alignment: .trailing, spacing: 4) {
                    more.frame(maxWidth: .infinity, alignment: .leading)
                    answers
                }
                .frame(maxWidth: .infinity, alignment: .trailing)
            }
            // The answers are 44 points to touch around 34 of capsule: the foot of the row gives the spare back.
            .padding(.bottom, -5)
        }
    }

    private func words(lines: Int?) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(name)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(theme.ink)
                .lineLimit(lines)
            if !why.isEmpty {
                Text(why)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.ink2)
                    .lineLimit(lines)
            }
        }
    }

    @ViewBuilder private var more: some View {
        if cut {
            Button(action: toggle) {
                HStack(spacing: 4) {
                    Text(open ? "Less" : "More")
                    Image(systemName: "chevron.down")
                        .imageScale(.small)
                        .rotationEffect(.degrees(open ? 180 : 0))
                }
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.accentInk)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}

/// As tall as what is in it, up to a limit; past that the scroll view in it scrolls.
private struct CappedHeight: Layout {
    let limit: CGFloat?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let whole = subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
        return CGSize(width: whole.width, height: min(whole.height, limit ?? .infinity))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}
