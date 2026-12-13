import LanternStore
import LanternSync
import SwiftUI

/// One chat. For now its messages as plain text; the stream, steps and composer come next.
struct ChatScreen: View {
    let slot: String
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme

    var body: some View {
        let chat = model.sync.state.chats.first { $0.slot == slot }
        let view = model.sync.state.views[slot]
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                ForEach(view?.items ?? [], id: \.key) { item in
                    if !item.text.isEmpty {
                        Text(item.text)
                            .font(.lantern(.reply))
                            .foregroundStyle(theme.ink)
                            .frame(maxWidth: .infinity, alignment: item.kind == .user ? .trailing : .leading)
                    }
                }
            }
            .padding(16)
        }
        .defaultScrollAnchor(.bottom)
        .background(theme.ground)
        .overlay {
            if view?.loaded != true {
                ProgressView().tint(theme.muted)
            }
        }
        .navigationTitle(chat?.title ?? "Chat")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            model.sync.follow(slot)
            if let chat { model.seen.markSeen(slot, at: chat.activeAt) }
        }
        .onDisappear { model.sync.unfollow(slot) }
    }
}
