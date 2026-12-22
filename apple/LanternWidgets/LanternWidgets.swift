import ActivityKit
import LanternLive
import SwiftUI
import WidgetKit

@main
struct LanternWidgets: WidgetBundle {
    var body: some Widget {
        LanternChatActivity()
        LanternShipActivity()
    }
}

/// A release's card on the lock screen and in the island: what step it is at, and at the end a Publish button that opens the app
/// (it only links: the app asks again, with Face ID). Worked out in LanternLive (shipLook); drawn in Shared/ShipViews.swift.
struct LanternShipActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ShipActivityAttributes.self) { context in
            ShipBanner(props: context.state, project: context.attributes.project, folder: context.attributes.folder, stale: context.isStale)
                .activityBackgroundTint(cardGround)
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let props = context.state
            let stale = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    ShipIslandLead(props: props, stale: stale).padding(.leading, 6).padding(.top, 2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.attributes.project).font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary).lineLimit(1).padding(.trailing, 6).padding(.top, 2)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    ShipBanner(props: props, project: context.attributes.project, folder: context.attributes.folder, stale: stale)
                        .padding(.horizontal, -12)
                }
            } compactLeading: {
                ShipSymbol(props: props, stale: stale, size: 14)
            } compactTrailing: {
                ShipIslandCompact(props: props, stale: stale)
            } minimal: {
                ShipSymbol(props: props, stale: stale, size: 14)
            }
            .keylineTint(cardColor(shipLook(props, stale: stale).hue))
            .widgetURL(shipLink(folder: context.attributes.folder, publish: false))
        }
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
