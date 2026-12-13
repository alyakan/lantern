import LanternDesign
import LanternLive
import SwiftUI

// The card's views, in Saffron & Ink's dark palette (the card is always dark, on the lock screen as in the island): drawn
// by the widget extension, and by the app's screenshot fixture (`-fixture live`). A small uppercase kicker in the state's
// colour says what is going on, the chat's title is in ink, the rest is grey; colour means one thing each, as in the app.

private let ink = Palette.dark

func cardHueOf(_ p: CardProps, stale: Bool) -> CardHue {
    p.chats != nil ? summaryLook(p, stale: stale).hue : chatLook(p, stale: stale).hue
}

/// The card's colours: saffron waits for you, cyan is Claude working, green is done, coral stopped, grey once stale.
func cardColor(_ hue: CardHue) -> Color {
    switch hue {
    case .working: Color(ink.working)
    case .needsYou: Color(ink.accent)
    case .done: Color(ink.done)
    case .failed: Color(ink.del)
    case .stale: Color(ink.muted)
    }
}

/// The card's ground behind the lock screen's glass.
let cardGround = Color(ink.surface).opacity(0.88)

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

/// The island's compact and minimal mark: the state's symbol.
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

/// A state's dot; a working one has a soft ring round it, as the app's working dot does.
struct CardDot: View {
    let hue: CardHue
    var size: CGFloat = 8

    var body: some View {
        ZStack {
            if hue == .working { Circle().stroke(cardColor(hue).opacity(0.35), lineWidth: 2).frame(width: size + 6, height: size + 6) }
            Circle().frame(width: size, height: size).hued(hue)
        }
        .frame(width: size + 6, height: size + 6)
    }
}

/// What is going on, small and in capitals, in the state's colour.
struct CardKicker: View {
    let text: String
    let hue: CardHue

    var body: some View {
        Text(text.uppercased()).font(.system(size: 12, weight: .bold)).tracking(0.6).lineLimit(1).hued(hue)
    }
}

/// How long a chat has been at it, ticking.
struct CardTimer: View {
    let since: Int

    var body: some View {
        Text(Date(timeIntervalSince1970: Double(since) / 1000), style: .timer)
            .font(.system(size: 13, weight: .medium).monospacedDigit())
            .foregroundStyle(Color(ink.muted))
            .multilineTextAlignment(.trailing)
            .frame(maxWidth: 64, alignment: .trailing)
    }
}

/// A chat's steps as segments, filled in its colour as they are done (a long plan is drawn in twelve).
struct CardSteps: View {
    let steps: StepsLook
    let hue: CardHue

    var body: some View {
        let count = min(steps.total, 12)
        let filled = steps.total <= 12 ? steps.done : Int((Double(steps.done) * 12 / Double(steps.total)).rounded())
        HStack(spacing: 3) {
            ForEach(0..<count, id: \.self) { i in
                Capsule().frame(height: 4).foregroundStyle(i < filled ? AnyShapeStyle(cardColor(hue)) : AnyShapeStyle(Color.white.opacity(0.14)))
            }
        }
    }
}

/// The lock-screen card: a chat's, or every chat's.
struct CardBanner: View {
    let props: CardProps?
    let stale: Bool

    var body: some View {
        Group {
            if let p = props {
                if p.chats != nil {
                    let l = summaryLook(p, stale: stale)
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 7) {
                            CardDot(hue: l.hue)
                            CardKicker(text: l.headline, hue: l.hue)
                            Spacer(minLength: 8)
                            Text("Lantern").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(ink.muted))
                        }
                        CardRows(look: l)
                    }
                } else {
                    let l = chatLook(p, stale: stale)
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 7) {
                            CardDot(hue: l.hue)
                            CardKicker(text: l.words, hue: l.hue)
                            Spacer(minLength: 8)
                            if l.timer { CardTimer(since: p.since) }
                        }
                        CardChatBody(props: p, look: l)
                    }
                }
            } else {
                HStack(spacing: 7) {
                    CardDot(hue: .stale)
                    CardKicker(text: "Lantern", hue: .stale)
                    Spacer()
                }
            }
        }
        .foregroundStyle(Color(ink.ink))
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
    }
}

/// A chat's title, its project and what it asks, then its steps and the session's use.
struct CardChatBody: View {
    let props: CardProps
    let look: ChatLook

    var body: some View {
        let title = props.title.flatMap { $0.isEmpty ? nil : $0 }
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title ?? props.project).font(.system(size: 18, weight: .semibold)).foregroundStyle(Color(ink.ink)).lineLimit(1)
                subline(title: title).font(.system(size: 14)).lineLimit(1)
            }
            if look.steps != nil || look.plan != nil {
                VStack(alignment: .leading, spacing: 6) {
                    if let steps = look.steps { CardSteps(steps: steps, hue: look.hue) }
                    HStack {
                        if let steps = look.steps { Text(steps.words) }
                        Spacer(minLength: 8)
                        if let plan = look.plan {
                            Text("Session \(plan.percent)%").foregroundStyle(plan.hue == .stale ? Color(ink.muted) : cardColor(plan.hue))
                        }
                    }
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(Color(ink.muted))
                }
            }
        }
    }

    /// The project (when the title took the first line), then what the chat asks, in saffron.
    private func subline(title: String?) -> Text {
        let project = title == nil ? nil : props.project
        let asks = look.asks.isEmpty ? nil : look.asks
        let projectText = Text(project ?? "").foregroundStyle(Color(ink.muted))
        switch (project, asks) {
        case let (.some, .some(a)):
            return projectText + Text("  ·  ").foregroundStyle(Color(ink.faint)) + Text(a).fontWeight(.semibold).foregroundStyle(cardColor(look.hue))
        case let (nil, .some(a)):
            return Text(a).fontWeight(.semibold).foregroundStyle(cardColor(look.hue))
        default:
            return projectText
        }
    }
}

/// The summary card's chats: up to three, then how many more.
struct CardRows: View {
    let look: SummaryLook

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(Array(look.rows.enumerated()), id: \.offset) { _, r in
                let hue = rowHue(r.status, stale: look.stale)
                HStack(spacing: 8) {
                    CardDot(hue: hue, size: 7)
                    Text(r.project).font(.system(size: 13, weight: .medium)).foregroundStyle(Color(ink.muted)).lineLimit(1).fixedSize()
                    if let title = r.title, !title.isEmpty {
                        Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color(ink.ink)).lineLimit(1)
                    }
                    Spacer(minLength: 6)
                    if r.status == .working, !look.stale, let since = r.since {
                        CardTimer(since: since)
                    } else if r.status != .working {
                        Text(cardWord(r.status)).font(.system(size: 13, weight: .semibold)).lineLimit(1).fixedSize().hued(hue)
                    }
                }
            }
            if look.more > 0 {
                Text("and \(look.more) more").font(.system(size: 12, weight: .medium)).foregroundStyle(Color(ink.faint)).padding(.leading, 22)
            }
        }
    }
}
