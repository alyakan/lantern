import LanternProtocol
import LanternStore
import LanternSync
import LanternView
import SwiftUI

/// The tightest limit across the providers as a small ring on Home: how full, amber or coral as it nears its end. A tap opens Usage.
struct UsageRing: View {
    let t: Tightest
    var size: CGFloat = 24
    var stroke: CGFloat = 3
    /// Its number inside the ring (left out when the number stands beside it).
    var number = true
    @Environment(\.theme) private var theme

    var body: some View {
        ZStack {
            Circle().stroke(theme.line, lineWidth: stroke)
            Circle()
                .trim(from: 0, to: max(0.02, Double(t.view.percent) / 100))
                .stroke(usageColor(t.view.tone, theme), style: StrokeStyle(lineWidth: stroke, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if number {
                Text("\(t.view.percent)")
                    .font(.system(size: 9, weight: .bold).monospacedDigit())
                    .foregroundStyle(theme.ink)
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel("Usage")
        .accessibilityValue(tightestText(t))
    }
}

/// The limit nearest its end, in the Chats head: a ring and its share, grey while there is room, saffron from 80%, coral at
/// the limit. A tap opens every provider's usage.
struct UsagePill: View {
    let t: Tightest
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 6) {
            UsageRing(t: t, size: 20, stroke: 3.5, number: false)
            Text("\(t.view.percent)%")
                .font(.system(size: 15, weight: .semibold).monospacedDigit())
                .foregroundStyle(t.view.tone == .ok ? theme.ink2 : usageColor(t.view.tone, theme))
        }
        .padding(.horizontal, 4)
        .accessibilityElement()
        .accessibilityLabel("Usage")
        .accessibilityValue(tightestText(t))
        .accessibilityHint("Opens the usage of every account")
    }
}

/// Grey while there is room, saffron near the limit, coral at it: saffron is for what needs you.
func usageColor(_ tone: UsageTone, _ theme: Theme) -> Color {
    switch tone {
    case .stop: theme.del
    case .warn: theme.accent
    case .ok: theme.muted
    }
}

/// Usage: every provider's limits, the one nearest its end first. A provider (or Claude account) with several limits is a card
/// of its own; one that has said nothing is a quiet line at the foot.
struct UsageSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    struct Reading: Identifiable {
        let id: String
        let provider: String
        let sub: String?
        let windows: [UsageWindow]
    }

    var body: some View {
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 30)) { context in
                list(now: Int(context.date.timeIntervalSince1970 * 1000))
            }
            .navigationTitle("Usage")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func readings(now: Int) -> [Reading] {
        let s = model.sync.state
        let ids = Array(NSOrderedSet(array: ["claude", "codex"] + s.providerUsage.keys.sorted())) as? [String] ?? []
        let accounts = s.plan?.accounts ?? []
        var all = ids.map { id in
            Reading(id: id, provider: id, sub: id == "claude" && !accounts.isEmpty ? "Default login" : nil,
                    windows: currentUsageWindows(readingOf(id, plan: s.plan, providers: s.providerUsage), now: now))
        }
        all += accounts.map { a in Reading(id: "claude:\(a.id)", provider: "claude", sub: a.name, windows: currentUsageWindows(accountUsage(a), now: now)) }
        return all
    }

    private func list(now: Int) -> some View {
        let all = readings(now: now)
        let used = { (ws: [UsageWindow]) in tightestOf(ws, now: now)?.used ?? 0 }
        let live = all.filter { !$0.windows.isEmpty }.sorted { used($0.windows) > used($1.windows) }
        let quiet = all.filter(\.windows.isEmpty)
        return ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Tightest limit first")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
                ForEach(live) { r in ProviderCard(reading: r, now: now) }
                if !quiet.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(Array(quiet.enumerated()), id: \.element.id) { i, r in
                            if i > 0 { Divider().overlay(theme.line).padding(.leading, 44) }
                            HStack(spacing: 10) {
                                ProviderBadge(id: r.provider, off: true)
                                Text(providerName(r.provider) + (r.sub.map { " · \($0)" } ?? ""))
                                    .font(.lantern(.body).weight(.semibold))
                                    .foregroundStyle(theme.ink2)
                                Spacer()
                                // The Mac learns a provider's limits from its chats: none has run on this one since it started.
                                Text("Shows once a chat runs on it").font(.lantern(.footnote)).foregroundStyle(theme.muted)
                            }
                            .padding(.vertical, 12)
                            .padding(.horizontal, 14)
                            .accessibilityElement(children: .combine)
                        }
                    }
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
            }
            .padding(16)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
    }
}

/// A provider's letter on its colour.
private struct ProviderBadge: View {
    let id: String
    var off = false
    @Environment(\.theme) private var theme

    private var look: (Color, Color) {
        if off { return (theme.raised, theme.ink2) }
        return switch id {
        case "claude": (Color(red: 0.85, green: 0.47, blue: 0.34), Color(red: 0.1, green: 0.09, blue: 0.07))
        case "codex": (.white, .black)
        case "antigravity": (theme.working, Color(red: 0.1, green: 0.09, blue: 0.07))
        default: (theme.notice, .white)
        }
    }

    var body: some View {
        Text(id == "codex" ? "X" : String(providerName(id).prefix(1)))
            .font(.system(size: 12, weight: .heavy))
            .foregroundStyle(look.1)
            .frame(width: 24, height: 24)
            .background(look.0, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(theme.line, lineWidth: id == "codex" && !off ? 1 : 0))
            .accessibilityHidden(true)
    }
}

/// A provider's card: its badge and name, then its limits, the tightest first.
private struct ProviderCard: View {
    let reading: UsageSheet.Reading
    let now: Int
    @Environment(\.theme) private var theme

    var body: some View {
        let first = tightestOf(reading.windows, now: now)
        let ordered = reading.windows.sorted { a, _ in a == first }
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                ProviderBadge(id: reading.provider)
                (Text(providerName(reading.provider)).foregroundStyle(theme.ink)
                    + Text(reading.sub.map { " · \($0)" } ?? "").foregroundStyle(theme.muted).fontWeight(.regular))
                    .font(.lantern(.body).weight(.semibold))
                    .accessibilityAddTraits(.isHeader)
            }
            ForEach(ordered, id: \.label) { w in LimitRow(view: windowOf(w, now: now)) }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// One limit: what it is and when it resets (coral once it is nearly out), its percent, and a bar.
private struct LimitRow: View {
    let view: WindowView
    @Environment(\.theme) private var theme

    var body: some View {
        let tight = view.tone != .ok
        let name = view.title == "Weekly limit" ? "Week" : view.title
        let when = view.tone == .stop ? "Limit reached" : paceWords(view.short)
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(when.isEmpty ? name : "\(name) · \(when)")
                    .font(.lantern(.footnote).weight(tight ? .semibold : .regular))
                    .foregroundStyle(tight ? theme.del : theme.ink2)
                Spacer(minLength: 8)
                Text("\(view.percent)%")
                    .font(.lantern(.callout).weight(.semibold).monospacedDigit())
                    .foregroundStyle(tight ? theme.del : theme.ink)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(theme.raised)
                    Capsule().fill(tight ? theme.del : theme.muted)
                        .frame(width: geo.size.width * max(0.02, Double(view.percent) / 100))
                }
            }
            .frame(height: 6)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(view.title): \(view.percent) percent used. \(view.note)")
    }
}
