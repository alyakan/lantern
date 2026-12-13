import LanternLink
import LanternStore
import SwiftUI

/// The app's first choice: pair with a Mac, or show its chats. A chats list is home; a chat is pushed onto it (on an iPad, or a
/// phone held wide, the chat sits beside the list).
struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            if model.state == .unpaired {
                PairView()
            } else {
                ChatsView()
            }
        }
        .tint(theme.accentInk)
        .animation(.smooth(duration: 0.35), value: model.state == .unpaired)
    }
}

/// The chats list with the open chat: a stack on a phone, side by side on an iPad.
struct ChatsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    #if DEBUG
        @State private var open: String? = Fixture.openSlot
    #else
        @State private var open: String?
    #endif

    var body: some View {
        NavigationSplitView {
            HomeView(open: $open)
                .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 440)
        } detail: {
            if let open {
                ChatScreen(slot: open)
                    .id(open)
            } else {
                NoChatView()
            }
        }
        .navigationSplitViewStyle(.balanced)
    }
}

/// What an iPad shows beside the list before a chat is picked.
struct NoChatView: View {
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "bubble.left.and.text.bubble.right")
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(theme.faint)
            Text("Pick a chat")
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
            Text("Its messages, steps and changes show here.")
                .font(.lantern(.callout))
                .foregroundStyle(theme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.ground)
    }
}

#if DEBUG
    #Preview {
        RootView().themed().environment(Fixture.home.model(appVersion: "0.1.0"))
    }
#endif
