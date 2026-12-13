import ActivityKit
import Foundation
import LanternLive
import LanternProtocol
import LanternStore
import LanternView

/// The lock-screen card, as the app runs it: SummaryCards decides when to put it up and what the Mac hears; this gives it
/// ActivityKit, follows the token for starting a card by push, and looks again whenever what decides it changes.
@MainActor
final class LiveCenter {
    static let shared = LiveCenter()

    private weak var model: AppModel?
    private var cards: SummaryCards?
    private var last: LiveWorld?

    func start(_ model: AppModel) {
        guard cards == nil else { return }
        self.model = model
        let cards = SummaryCards(maker: ActivityMaker(), tell: { [weak model] card, start in
            guard let model else { return false }
            return try await model.sync.liveActivity(card: card, startToken: start)
        }, now: { Int(Date().timeIntervalSince1970 * 1000) })
        self.cards = cards
        Task {
            for await token in Activity<LiveActivityAttributes>.pushToStartTokenUpdates {
                await cards.takeStartToken(hex(token))
            }
        }
    }

    /// A session with the Mac is ready: it hears of the card again.
    func connected() {
        guard let cards else { return }
        Task { await cards.connected() }
    }

    /// What decides the card, now; looked at again only when it changed.
    func look(foreground: Bool) {
        guard let model, let cards else { return }
        var connected = false
        if case .connected = model.state { connected = true }
        let world = LiveWorld(summary: connected && model.sync.has("livesummary"), connected: connected, foreground: foreground,
                              busy: model.sync.state.chats.contains { $0.status == .working || $0.status == .needsYou })
        guard world != last else { return }
        last = world
        Task { await cards.look(world) }
    }
}

#if DEBUG
    import SwiftUI

    /// Screenshots: the cards as the Mac would fill them.
    enum SampleCards {
        static var summary: CardProps {
            let now = Int(Date().timeIntervalSince1970 * 1000)
            return CardProps(project: "Lantern", status: .needsYou, since: now - 600_000, chats: [
                CardChat(project: "lantern", status: .needsYou, title: "Phone reconnect after sleep"),
                CardChat(project: "fuelfox", status: .working, title: "Meal plan sync", since: now - 180_000),
                CardChat(project: "lantern", status: .working, title: "Native app: chats list", since: now - 840_000),
            ], counts: CardCounts(needsYou: 1, working: 3, done: 1, failed: 0))
        }

        static var chat: CardProps {
            CardProps(project: "lantern", status: .needsYou, since: Int(Date().timeIntervalSince1970 * 1000) - 420_000,
                      title: "Release 0.1.170", stepsDone: 3, stepsTotal: 5, needs: "command", plan: 84)
        }

        static var working: CardProps {
            CardProps(project: "fuelfox", status: .working, since: Int(Date().timeIntervalSince1970 * 1000) - 185_000,
                      title: "Meal plan sync", stepsDone: 2, stepsTotal: 6, plan: 42)
        }
    }

    extension LiveCenter {
        /// A summary card put up at once.
        func showSample() {
            _ = try? ActivityMaker().start(SampleCards.summary, staleAt: Date().addingTimeInterval(1500))
        }
    }

    /// The cards as the lock screen shows them, for a screenshot (the simulator's lock screen can't be shot from here).
    struct LiveCardPreview: View {
        var body: some View {
            ScrollView {
                VStack(spacing: 14) {
                    ForEach(Array([(SampleCards.chat, false), (SampleCards.working, false), (SampleCards.working, true), (SampleCards.summary, false)].enumerated()), id: \.offset) { _, c in
                        CardBanner(props: c.0, stale: c.1)
                            .background(cardGround, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                    }
                    // The island, expanded and compact, as the phone draws it at the top.
                    ForEach(Array([SampleCards.chat, SampleCards.summary].enumerated()), id: \.offset) { _, p in
                        VStack(spacing: 0) {
                            HStack(alignment: .top) {
                                IslandLead(props: p, stale: false)
                                Spacer()
                                IslandTrail(props: p, stale: false)
                            }
                            IslandBody(props: p, stale: false).padding(.top, 6)
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 22).padding(.vertical, 18)
                        .background(.black, in: RoundedRectangle(cornerRadius: 40, style: .continuous))
                    }
                    HStack(spacing: 24) {
                        ForEach(Array([SampleCards.chat, SampleCards.working, SampleCards.summary].enumerated()), id: \.offset) { _, p in
                            HStack(spacing: 34) {
                                CardSymbol(props: p, stale: false, size: 14)
                                IslandCompact(props: p, stale: false)
                            }
                            .padding(.horizontal, 12).frame(height: 36)
                            .background(.black, in: Capsule())
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 70)
            }
            .background(LinearGradient(colors: [Color(red: 0.16, green: 0.2, blue: 0.32), Color(red: 0.42, green: 0.3, blue: 0.22)], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        }
    }
#endif

private func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

/// Starts Lantern's card with ActivityKit, and finds those already up.
@MainActor
private final class ActivityMaker: LiveCardMaker {
    func start(_ props: CardProps, staleAt: Date) throws -> any LiveCardHandle {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { throw CocoaError(.featureUnsupported) }
        let content = ActivityContent(state: LiveActivityAttributes.ContentState(name: liveActivityName, props: props.json), staleDate: staleAt)
        return ActivityCard(try Activity.request(attributes: LiveActivityAttributes(), content: content, pushType: .token))
    }

    func onLockScreen() -> [any LiveCardHandle] {
        Activity<LiveActivityAttributes>.activities.map(ActivityCard.init)
    }
}

@MainActor
private final class ActivityCard: LiveCardHandle {
    /// ActivityKit's handle isn't marked Sendable; it is only used from here, on the main actor.
    nonisolated(unsafe) let activity: Activity<LiveActivityAttributes>
    var id: String { activity.id }

    init(_ activity: Activity<LiveActivityAttributes>) {
        self.activity = activity
    }

    /// The token if Apple has made it already; a later one comes through onToken.
    func pushToken() async -> String? { activity.pushToken.map(hex) }

    func onToken(_ take: @escaping (String) -> Void) {
        let activity = activity
        Task { @MainActor in
            for await token in activity.pushTokenUpdates { take(hex(token)) }
        }
    }

    func end() async {
        await activity.end(nil, dismissalPolicy: .immediate)
    }
}
