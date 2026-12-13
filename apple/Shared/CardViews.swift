import LanternLive
import SwiftUI

// The card's views: drawn by the widget extension, and by the app's screenshot fixture (`-fixture live`).

func cardHueOf(_ p: CardProps, stale: Bool) -> CardHue {
    p.chats != nil ? summaryLook(p, stale: stale).hue : chatLook(p, stale: stale).hue
}

/// The card's colours: the states as the app shows them, grey once stale.
func cardColor(_ hue: CardHue) -> Color {
    switch hue {
    case .working: Color(red: 0.23, green: 0.51, blue: 0.96)
    case .needsYou: Color(red: 0.95, green: 0.72, blue: 0.02)
    case .done: Color(red: 0.13, green: 0.77, blue: 0.37)
    case .failed: Color(red: 0.94, green: 0.27, blue: 0.27)
    case .stale: Color(red: 0.56, green: 0.56, blue: 0.58)
    }
}

/// With the screen dimmed (always-on) colour gives way to white.
struct CardHued: ViewModifier {
    let hue: CardHue
    @Environment(\.isLuminanceReduced) private var dim

    func body(content: Content) -> some View {
        content.foregroundStyle(dim ? .white : cardColor(hue))
    }
}

extension View {
    func hued(_ hue: CardHue) -> some View { modifier(CardHued(hue: hue)) }
}

struct CardSymbol: View {
    let props: CardProps?
    let stale: Bool
    let size: CGFloat

    var body: some View {
        let (name, hue): (String, CardHue) = props.map { p in
            p.chats != nil ? (summaryLook(p, stale: stale).symbol, summaryLook(p, stale: stale).hue) : (chatLook(p, stale: stale).symbol, chatLook(p, stale: stale).hue)
        } ?? ("ellipsis.bubble.fill", .stale)
        Image(systemName: name).font(.system(size: size, weight: .semibold)).hued(hue)
    }
}

struct CardHeadline: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        if let p = props {
            if p.chats != nil {
                let l = summaryLook(p, stale: stale)
                Text(l.headline).font(.system(size: 15, weight: .semibold)).hued(l.hue)
            } else {
                let l = chatLook(p, stale: stale)
                Text(l.words).font(.system(size: 15, weight: .semibold)).hued(l.hue)
            }
        }
    }
}

struct CardBanner: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        Group {
            if let p = props {
                if p.chats != nil {
                    let l = summaryLook(p, stale: stale)
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 10) {
                            Image(systemName: l.symbol).font(.system(size: 22, weight: .semibold)).hued(l.hue)
                            Text("Lantern").font(.system(size: 17, weight: .bold))
                            Spacer()
                            Text(l.headline).font(.system(size: 14, weight: .semibold)).hued(l.hue)
                        }
                        CardRows(look: l)
                    }
                } else {
                    let l = chatLook(p, stale: stale)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 12) {
                            Image(systemName: l.symbol).font(.system(size: 26, weight: .semibold)).hued(l.hue)
                            CardHeading(props: p)
                            Spacer()
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(l.words).font(.system(size: 15, weight: .semibold)).hued(l.hue)
                                if l.timer {
                                    Text(Date(timeIntervalSince1970: Double(p.since) / 1000), style: .timer)
                                        .font(.system(size: 13).monospacedDigit()).hued(l.hue)
                                        .multilineTextAlignment(.trailing).fixedSize()
                                }
                            }
                        }
                        CardChatBody(props: p, look: l, heading: false)
                    }
                }
            } else {
                HStack {
                    Image(systemName: "ellipsis.bubble.fill")
                    Text("Lantern").font(.system(size: 17, weight: .bold))
                    Spacer()
                }
            }
        }
        .foregroundStyle(.white)
        .padding(14)
    }
}

struct CardHeading: View {
    let props: CardProps

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(props.project).font(.system(size: 17, weight: .bold)).lineLimit(1)
            if let title = props.title, !title.isEmpty {
                Text(title).font(.system(size: 13)).opacity(0.7).lineLimit(1).minimumScaleFactor(0.8)
            }
        }
    }
}

/// A chat's steps and what it asks, under its heading.
struct CardChatBody: View {
    let props: CardProps
    let look: ChatLook
    var heading = true

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if heading { CardHeading(props: props) }
            if let steps = look.steps {
                ProgressView(value: Double(steps.done), total: Double(steps.total)).tint(cardColor(look.hue))
                Text(steps.words).font(.system(size: 12).monospacedDigit()).opacity(0.7)
            }
            if !look.asks.isEmpty || look.plan != nil {
                HStack(spacing: 8) {
                    if !look.asks.isEmpty { Text(look.asks).font(.system(size: 13, weight: .semibold)).hued(look.hue) }
                    Spacer()
                    if let plan = look.plan { Text("Session \(plan.percent)%").font(.system(size: 12).monospacedDigit()).hued(plan.hue) }
                }
            }
        }
    }
}

/// The summary card's chats: up to three, then how many more.
struct CardRows: View {
    let look: SummaryLook

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(look.rows.enumerated()), id: \.offset) { _, r in
                let hue = rowHue(r.status, stale: look.stale)
                HStack(spacing: 8) {
                    Image(systemName: cardSymbol(r.status)).font(.system(size: 14)).hued(hue)
                    Text(r.project).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                    if let title = r.title, !title.isEmpty { Text(title).font(.system(size: 13)).opacity(0.7).lineLimit(1) }
                    Spacer()
                    if r.status == .working, !look.stale, let since = r.since {
                        Text(Date(timeIntervalSince1970: Double(since) / 1000), style: .timer)
                            .font(.system(size: 13).monospacedDigit()).hued(hue).multilineTextAlignment(.trailing).fixedSize()
                    } else {
                        Text(cardWord(r.status)).font(.system(size: 13, weight: .semibold)).hued(hue)
                    }
                }
            }
            if look.more > 0 { Text("and \(look.more) more").font(.system(size: 12)).opacity(0.6) }
        }
    }
}
