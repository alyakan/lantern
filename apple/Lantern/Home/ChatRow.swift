import LanternDesign
import LanternView
import SwiftUI

/// A chat in a project's inbox, as a mail app lists a message: a dot when there is something to see (saffron needs you, cyan
/// working, ink new), the title (bold while it holds something for you), when at the right, and what it last said in two grey
/// lines under it. A search across projects puts the project's name, in its colour, before what it said.
struct InboxRow: View {
    let row: Row
    let now: Int
    var showProject = false
    @Environment(\.theme) private var theme

    private var quiet: Bool { row.status == .asleep || row.status == .ended }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            // The dot's column is kept when there is no dot, so every title starts in the same place.
            ZStack { StatusMark(row: row) }
                .frame(width: 10, height: 20)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(row.title)
                        .font(.lantern(.body).weight(row.unread || row.status == .needsYou ? .semibold : .regular))
                        .foregroundStyle(quiet ? theme.muted : theme.ink)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    when
                }
                (projectWords + Text(subtitle).foregroundStyle(theme.muted))
                    .font(.lantern(.callout))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .alignmentGuide(.listRowSeparatorLeading) { _ in 20 }
        .accessibilityElement(children: .combine)
        .accessibilityValue(accessibilityStatus)
    }

    private var projectWords: Text {
        guard showProject, !row.project.isEmpty else { return Text("") }
        return Text(row.project).foregroundStyle(theme.tint(row.projectColor).fg) + Text(" · ").foregroundStyle(theme.faint)
    }

    /// What it last said; an agent says its role, a Lead how its team stands.
    private var subtitle: String {
        if let team = row.team, row.preview == nil { return teamSummary(team) }
        return row.preview ?? row.role ?? (row.status == .needsYou ? "Needs you" : "Nothing said yet")
    }

    @ViewBuilder private var when: some View {
        switch row.status {
        case .working:
            Text(row.elapsed.map(short) ?? "now")
                .font(.lantern(.footnote).monospacedDigit())
                .foregroundStyle(theme.muted)
        case .needsYou:
            Text("Needs you")
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(theme.accentInk)
        default:
            Text(row.status == .asleep ? "Asleep" : row.status == .ended ? "Stopped" : String(doneWhen(row.activeAt, now: now).dropFirst(5)))
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
        }
    }

    private var accessibilityStatus: String {
        switch row.status {
        case .working: "Working"
        case .needsYou: "Needs you"
        default: row.unread ? "Unread" : ""
        }
    }
}

/// A project on Home: a dot for what is in it (saffron needs you, cyan working, ink new), its name in its colour, when its
/// latest chat moved, and how its chats stand in grey under it. A tap opens its chats.
struct ProjectRow: View {
    let group: LanternView.Group
    let now: Int
    @Environment(\.theme) private var theme

    private var name: String { group.project.isEmpty ? "No project" : group.project }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            ZStack { mark }.frame(width: 10, height: 20)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(name)
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(group.project.isEmpty ? theme.ink2 : theme.tint(group.color).fg)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Text(group.working > 0 ? "now" : String(doneWhen(group.latestAt, now: now).dropFirst(5)))
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.muted)
                }
                Text(projectLine(group))
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .alignmentGuide(.listRowSeparatorLeading) { _ in 20 }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(name), \(projectLine(group))")
    }

    @ViewBuilder private var mark: some View {
        if group.needsYou > 0 {
            Dot(color: theme.accent)
        } else if group.working > 0 {
            WorkingDot(color: theme.working)
        } else if group.unread > 0 {
            Dot(color: theme.ink)
        }
    }
}

/// A project's letter on its colour: the chat is placed before it is read.
struct ProjectTile: View {
    let initial: String
    let color: String?
    var size: CGFloat = 42
    @Environment(\.theme) private var theme

    var body: some View {
        let tint = theme.tint(color)
        Text(initial)
            .font(.system(size: size * 0.42, weight: .semibold, design: .rounded))
            .foregroundStyle(tint.fg)
            .frame(width: size, height: size)
            .background(tint.bg, in: RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// How a chat stands, as a dot: saffron for what waits on you, cyan breathing while Claude works, the ink for what is new
/// (saffron is kept for what you act on).
struct StatusMark: View {
    let row: Row
    @Environment(\.theme) private var theme

    var body: some View {
        if row.pinned, row.status != .working, row.status != .needsYou, !row.unread {
            Image(systemName: "pin.fill")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(theme.faint)
                .rotationEffect(.degrees(45))
        } else if row.status == .needsYou || (row.team?.needsYou ?? 0) > 0 {
            Dot(color: theme.accent)
        } else if row.status == .working {
            WorkingDot(color: theme.working)
        } else if row.unread {
            Dot(color: theme.ink)
        }
    }
}

struct Dot: View {
    let color: Color
    var body: some View {
        Circle().fill(color).frame(width: 9, height: 9)
    }
}

/// A dot that breathes, slowly, while Claude works (still when the reader asks for less motion).
struct WorkingDot: View {
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var lit = false

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: 9, height: 9)
            .opacity(still ? 1 : lit ? 1 : 0.35)
            .onAppear {
                guard !still else { return }
                withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { lit = true }
            }
    }
}
