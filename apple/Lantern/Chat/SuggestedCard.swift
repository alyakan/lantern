import LanternStore
import LanternView
import SwiftUI

/// Over a coordinator's threads line: the threads it suggested, each with what it is for and a Start and a Dismiss. Nothing
/// starts until the user says so. Nothing is drawn when none waits (or on a Mac that can't start them).
struct SuggestedCard: View {
    let slot: String
    /// In the Threads sheet's Suggested tab: every suggestion, with no frame of its own around the list.
    var inSheet = false
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    /// The suggestion being started or dismissed: its buttons wait for the Mac.
    @State private var busy: String?
    @State private var problem: String?

    /// Past this many the rest wait: starting or dismissing one brings the next up.
    private static let shown = 3

    var body: some View {
        let all = suggestionsOf(model.sync.state.chats, lead: slot)
        if !all.isEmpty, allowed, inSheet {
            // In the sheet: a quiet lede, then a card for each, as the threads are.
            VStack(alignment: .leading, spacing: 8) {
                Text("Start the ones you want; nothing runs until you do.")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.ink2)
                    .padding(.horizontal, 4)
                ForEach(all) { s in
                    row(s)
                        .padding(.leading, 14)
                        .padding(.trailing, 8)
                        .padding(.vertical, 4)
                        .background(theme.raised, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.del)
                }
            }
            .animation(.smooth(duration: 0.3), value: all.map(\.id))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Suggested threads")
        } else if !all.isEmpty, allowed {
            let list = Array(all.prefix(Self.shown))
            VStack(alignment: .leading, spacing: 10) {
                Text("Suggested · start when you want")
                    .font(.system(size: 12, weight: .bold))
                    .tracking(0.5)
                    .textCase(.uppercase)
                    .foregroundStyle(theme.accentInk)
                ForEach(Array(list.enumerated()), id: \.element.id) { n, s in
                    if n > 0 { Rectangle().fill(theme.line).frame(height: 0.5) }
                    row(s)
                }
                if all.count > list.count {
                    Text("\(all.count - list.count) more waiting")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.faint)
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.del)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.accent.opacity(0.55), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
            .animation(.smooth(duration: 0.3), value: list.map(\.id))
            .transition(.opacity)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Suggested threads")
        }
    }

    private var allowed: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasCoordinator
    }

    private func row(_ s: SuggestedThread) -> some View {
        HStack(spacing: 10) {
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
            Button("Dismiss") { act(s.id) { try await model.sync.dismissSuggested(slot, s.id) } }
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.muted)
                .frame(minHeight: 44)
                .buttonStyle(.plain)
            Button { act(s.id) { try await model.sync.startSuggested(slot, s.id) } } label: {
                Text("Start")
                    .font(.lantern(.footnote).weight(.bold))
                    .foregroundStyle(inSheet ? theme.onAccent : theme.ink)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 34)
                    .background(inSheet ? theme.accent : theme.raised, in: Capsule())
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
        }
        .disabled(busy != nil)
        .opacity(busy == s.id ? 0.5 : 1)
        .accessibilityElement(children: .combine)
    }

    private func act<T>(_ id: String, _ work: @escaping () async throws -> T) {
        guard busy == nil else { return }
        busy = id
        problem = nil
        Task {
            defer { busy = nil }
            do {
                #if DEBUG
                    if Fixture.requested != nil {
                        try await Task.sleep(for: .milliseconds(300))
                        return
                    }
                #endif
                _ = try await work()
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}
