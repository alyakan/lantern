import LanternProtocol
import LanternView
import SwiftUI

extension Theme {
    /// A state's colour. Only what needs you is loud (red blocked, saffron your call, amber a ticket to move); the rest is quiet.
    func hue(_ tone: WorkTone) -> Color {
        let dark = palette == .dark
        switch tone {
        case .bad: return del
        case .you: return accent
        case .move: return Color(hex: dark ? "#e0a43a" : "#a86b00")
        case .wait: return working
        case .ready: return Color(hex: dark ? "#3fc1c6" : "#0f8a8f")
        case .local: return Color(hex: dark ? "#b794f4" : "#7c4fd0")
        case .todo: return muted
        case .done: return done
        }
    }

    /// An item's colour: its state's, or the warning amber when its step goes around a rule (merging what nobody approved).
    func hue(_ item: RemoteWorkItem) -> Color {
        hue(item.next?.warn == true ? .move : workTone(item))
    }

    /// An item's colour for words: saffron reads too faint as text on a light page, so what is yours is written in its ink.
    func words(_ item: RemoteWorkItem) -> Color {
        item.next?.warn != true && workTone(item) == .you ? accentInk : hue(item)
    }

    /// The stages still ahead on a track.
    var trackAhead: Color { palette == .dark ? Color(hex: "#39393d") : line }
}

/// An item's pipeline as Saffron & Ink's track, a bar a stage (issue, branch, pull request, checks, review, merge, release):
/// done behind it, its state's colour where it is, quiet ahead (a skipped issue stage is only an outline). On its details
/// (`named`) the bars are taller and each stage is named under its bar.
struct WorkTrack: View {
    let item: RemoteWorkItem
    let issues: Bool
    var named = false
    var tint: Color?
    @Environment(\.theme) private var theme

    var body: some View {
        let nodes = workPath(item, issues: issues)
        let at = nodes.first { $0.state == .now } ?? nodes.last
        let hue = tint ?? theme.hue(item)
        VStack(spacing: 6) {
            HStack(spacing: 3) {
                ForEach(nodes, id: \.stage) { n in
                    bar(n, hue: hue)
                }
            }
            if named {
                HStack(spacing: 3) {
                    ForEach(nodes, id: \.stage) { n in
                        Text(n.label)
                            .font(.system(size: 11, weight: n.state == .now ? .bold : .regular))
                            .foregroundStyle(n.state == .past ? theme.done : n.state == .now ? hue : theme.ink2)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("At \(at?.label ?? ""), \(workTone(item).word)")
    }

    @ViewBuilder
    private func bar(_ n: WorkPathNode, hue: Color) -> some View {
        let shape = Capsule()
        let height: CGFloat = named ? 6 : 4
        if n.state == .skip {
            shape.strokeBorder(theme.trackAhead, lineWidth: 1).frame(height: height).frame(maxWidth: .infinity)
        } else {
            shape.fill(n.state == .past ? theme.done : n.state == .now ? hue : theme.trackAhead).frame(height: height).frame(maxWidth: .infinity)
        }
    }
}
