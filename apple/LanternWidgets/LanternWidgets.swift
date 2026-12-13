import ActivityKit
import LanternLive
import SwiftUI
import WidgetKit

@main
struct LanternWidgets: WidgetBundle {
    var body: some Widget {
        LanternChatActivity()
    }
}

/// The card on the lock screen and in the Dynamic Island: a chat's state, or (a Mac that keeps one) every chat's. What it says
/// is worked out in LanternLive (cardProps, chatLook, summaryLook); this only draws it.
struct LanternChatActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            CardBanner(props: cardProps(context.state.props), stale: context.isStale)
                .activityBackgroundTint(Color.black.opacity(0.55))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let props = cardProps(context.state.props)
            let stale = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    CardSymbol(props: props, stale: stale, size: 28).padding(.leading, 6)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    CardHeadline(props: props, stale: stale).padding(.trailing, 6)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if let props {
                        if props.chats != nil { CardRows(look: summaryLook(props, stale: stale)) } else { CardChatBody(props: props, look: chatLook(props, stale: stale)) }
                    }
                }
            } compactLeading: {
                CardSymbol(props: props, stale: stale, size: 15)
            } compactTrailing: {
                Text(props.map { $0.chats != nil ? summaryLook($0, stale: stale).compact : chatLook($0, stale: stale).compact } ?? "")
                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                    .foregroundStyle(cardColor(props.map { cardHueOf($0, stale: stale) } ?? .stale))
            } minimal: {
                CardSymbol(props: props, stale: stale, size: 15)
            }
        }
    }
}

