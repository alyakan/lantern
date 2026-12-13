import LanternDesign
import LanternView
import SwiftUI

/// One chat in the list, as a message app lists a conversation: the project's tile, the title, the line it last said, and at
/// the right when it was, or how it stands.
struct ChatRow: View {
    let row: Row
    let now: Int
    /// Its project before the line it said (not under a project's own header).
    var showProject = true
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            ProjectTile(initial: row.initial, color: row.projectColor, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    // Regular, and semibold only while it holds something new.
                    Text(row.title)
                        .font(.lantern(.body).weight(row.unread ? .semibold : .regular))
                        .foregroundStyle(theme.ink)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    when
                }
                HStack(alignment: .center, spacing: 8) {
                    (projectWords + Text(subtitle).foregroundStyle(theme.muted))
                        .font(.lantern(.callout))
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    StatusMark(row: row)
                }
            }
        }
        .padding(.vertical, 2)
        .opacity(row.status == .asleep ? 0.6 : 1)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(accessibilityStatus)
    }

    /// Its project's name in the project's colour, before what it last said.
    private var projectWords: Text {
        guard showProject, !row.project.isEmpty, row.preview != nil || row.role != nil || row.team != nil else { return Text("") }
        return Text(row.project).foregroundStyle(theme.tint(row.projectColor).fg) + Text(" · ").foregroundStyle(theme.faint)
    }

    /// What it last said, or its project when the Mac sent no line; an agent says its role.
    private var subtitle: String {
        if let preview = row.preview { return preview }
        if let role = row.role { return role }
        if let team = row.team { return teamSummary(team) }
        return row.project.isEmpty ? "No project" : row.project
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

/// A chat in its project's card: a dot before the title only when there is something to see (working, needs you, new), the
/// title, its state in grey under it ("editing 3 files", "asleep", "done 01:10"), and how long it has worked at the right.
struct ProjectChatRow: View {
    let row: Row
    let now: Int
    @Environment(\.theme) private var theme

    private var quiet: Bool { row.status == .asleep || row.status == .ended }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .center, spacing: 8) {
                    mark
                    Text(row.title)
                        .font(.lantern(.body).weight(row.unread || row.status == .needsYou ? .semibold : .regular))
                        .foregroundStyle(quiet ? theme.muted : theme.ink)
                        .lineLimit(1)
                }
                Text(standingLine(row, now: now))
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if row.status == .working, let elapsed = row.elapsed {
                Text(short(elapsed))
                    .font(.lantern(.callout).weight(.semibold).monospacedDigit())
                    .foregroundStyle(theme.ink2)
            }
        }
        .padding(.vertical, 5)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var mark: some View {
        if row.status == .needsYou || (row.team?.needsYou ?? 0) > 0 {
            Dot(color: theme.accent)
        } else if row.status == .working {
            WorkingDot(color: theme.working)
                .background(Circle().fill(theme.working.opacity(0.22)).frame(width: 17, height: 17))
        } else if row.unread {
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
