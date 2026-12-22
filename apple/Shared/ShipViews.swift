import LanternDesign
import LanternLive
import SwiftUI

// The Ship card's views, in Saffron & Ink's dark palette like the chat card's (CardViews.swift): drawn by the widget extension, and by
// the app's screenshot fixture (`-fixture shiplive`). Publish is a link into the app, which asks again there: a lock screen can't publish.

private let ink = Palette.dark

/// The lock-screen card for a release.
struct ShipBanner: View {
    let props: ShipProps
    let project: String
    let folder: String
    let stale: Bool

    var body: some View {
        let l = shipLook(props, stale: stale)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 7) {
                CardDot(hue: l.hue)
                CardKicker(text: l.words, hue: l.hue)
                Spacer(minLength: 8)
                if l.timer { CardTimer(since: props.since * 1000) }
                else { Text(project).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(ink.muted)).lineLimit(1) }
            }
            Text(props.title).font(.system(size: 18, weight: .semibold)).foregroundStyle(Color(ink.ink)).lineLimit(2)
            if !props.step.isEmpty {
                Text(props.step).font(.system(size: 14)).foregroundStyle(Color(ink.muted)).lineLimit(1)
            }
            if let steps = l.steps {
                VStack(alignment: .leading, spacing: 6) {
                    CardSteps(steps: steps, hue: l.hue)
                    Text(steps.words).font(.system(size: 12, weight: .medium).monospacedDigit()).foregroundStyle(Color(ink.muted))
                }
            }
            if l.canPublish, let url = shipLink(folder: folder, publish: true) {
                Link(destination: url) {
                    Text("Publish…")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color(ink.onAccent))
                        .padding(.horizontal, 18).padding(.vertical, 9)
                        .background(Color(ink.accent), in: Capsule())
                }
            }
        }
        .foregroundStyle(Color(ink.ink))
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
    }
}

/// The compact island's right side: the steps done, or a ticking timer.
struct ShipIslandCompact: View {
    let props: ShipProps
    let stale: Bool

    var body: some View {
        let l = shipLook(props, stale: stale)
        if l.timer, l.steps == nil {
            Text(Date(timeIntervalSince1970: Double(props.since)), style: .timer)
                .font(.system(size: 13, weight: .semibold).monospacedDigit()).multilineTextAlignment(.trailing).frame(maxWidth: 40).hued(l.hue)
        } else {
            Text(l.steps.map { "\($0.done)/\($0.total)" } ?? l.words).font(.system(size: 13, weight: .semibold).monospacedDigit()).lineLimit(1).hued(l.hue)
        }
    }
}

/// The expanded island's top left: the state's dot and word.
struct ShipIslandLead: View {
    let props: ShipProps
    let stale: Bool

    var body: some View {
        let l = shipLook(props, stale: stale)
        HStack(spacing: 6) {
            CardDot(hue: l.hue)
            CardKicker(text: l.words, hue: l.hue)
        }
    }
}

/// The island's compact and minimal mark: the state's symbol.
struct ShipSymbol: View {
    let props: ShipProps
    let stale: Bool
    let size: CGFloat

    var body: some View {
        let l = shipLook(props, stale: stale)
        Image(systemName: l.symbol).font(.system(size: size, weight: .semibold)).hued(l.hue)
    }
}
