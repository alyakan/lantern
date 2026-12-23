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
    @State private var problem: String?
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
                    .padding(.trailing, 8)
                    .padding(.vertical, 4)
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
            // Clipped, so a row on its way out is never drawn over the heading that comes down on it.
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
        if let problem {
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
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(s.name)
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.ink)
                    .lineLimit(2)
                if !s.why.isEmpty {
                    Text(s.why)
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.ink2)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 4)
            Button("Dismiss") { act(s.id, .dismiss) }
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.muted)
                .frame(minHeight: 44)
                .buttonStyle(.plain)
                .opacity(starting ? 0 : 1)
            Button { act(s.id, .start) } label: { startLabel(r) }
                .buttonStyle(.plain)
        }
        // The pressed row answers at full strength; the others wait for the Mac.
        .disabled(busy && r.phase == .resting)
        .allowsHitTesting(r.phase == .resting)
        .opacity(r.choice == .dismiss ? 0.45 : 1)
        .animation(.smooth(duration: 0.2), value: r.phase)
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
        withAnimation(motion) { problem = nil }
        kept.wrappedValue = next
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
                withAnimation(motion) {
                    kept.wrappedValue?.refused(id)
                    problem = error.localizedDescription
                }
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
