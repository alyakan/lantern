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
/// is worked out in LanternLive (cardProps, chatLook, summaryLook); this only draws it (Shared/CardViews.swift).
struct LanternChatActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LiveActivityAttributes.self) { context in
            CardBanner(props: cardProps(context.state.props), stale: context.isStale)
                .activityBackgroundTint(cardGround)
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let props = cardProps(context.state.props)
            let stale = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    IslandLead(props: props, stale: stale).padding(.leading, 6).padding(.top, 2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    IslandTrail(props: props, stale: stale).padding(.trailing, 6).padding(.top, 2)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    IslandBody(props: props, stale: stale).padding(.horizontal, 6).padding(.top, 6)
                }
            } compactLeading: {
                CardSymbol(props: props, stale: stale, size: 14)
            } compactTrailing: {
                IslandCompact(props: props, stale: stale)
            } minimal: {
                CardSymbol(props: props, stale: stale, size: 14)
            }
            .keylineTint(cardColor(props.map { cardHueOf($0, stale: stale) } ?? .stale))
        }
    }
}
