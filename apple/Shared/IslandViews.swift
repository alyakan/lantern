import LanternLive
import SwiftUI

// The Dynamic Island's regions: drawn by the widget extension, and by the app's screenshot fixture (`-fixture live`).

/// The expanded island's top left: the state, as on the lock screen ("Lantern" for every chat's card).
struct IslandLead: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        HStack(spacing: 6) {
            if let p = props, p.chats == nil {
                let l = chatLook(p, stale: stale)
                CardDot(hue: l.hue)
                CardKicker(text: l.words, hue: l.hue)
            } else {
                let hue = props.map { cardHueOf($0, stale: stale) } ?? .stale
                CardDot(hue: hue)
                Text("Lantern").font(.system(size: 13, weight: .semibold)).foregroundStyle(.white)
            }
        }
    }
}

/// The expanded island's top right: how long a working chat has been at it.
struct IslandTrail: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        if let p = props, p.chats == nil, chatLook(p, stale: stale).timer {
            CardTimer(since: p.since)
        }
    }
}

/// The expanded island's body: the chat (title, what it asks, steps), or every chat's counts and rows.
struct IslandBody: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        if let p = props {
            if p.chats != nil {
                let l = summaryLook(p, stale: stale)
                VStack(alignment: .leading, spacing: 10) {
                    CardKicker(text: l.headline, hue: l.hue)
                    CardRows(look: l)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                CardChatBody(props: p, look: chatLook(p, stale: stale)).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// The compact island's right side: steps done, a ticking timer, or a count, in the state's colour.
struct IslandCompact: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        if let p = props {
            if p.chats == nil, case let l = chatLook(p, stale: stale), l.timer, l.steps == nil {
                Text(Date(timeIntervalSince1970: Double(p.since) / 1000), style: .timer)
                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 40)
                    .hued(l.hue)
            } else {
                Text(p.chats != nil ? summaryLook(p, stale: stale).compact : chatLook(p, stale: stale).compact)
                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                    .lineLimit(1)
                    .hued(cardHueOf(p, stale: stale))
            }
        }
    }
}
