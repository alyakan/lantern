import SwiftUI

/// A placeholder page until the chats list arrives (milestone 4): the ground, the title and the one saffron action.
struct RootView: View {
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Lantern")
                .font(.lantern(.largeTitle))
                .foregroundStyle(theme.ink)
            Text("Your chats on the Mac will be here.")
                .font(.lantern(.body))
                .foregroundStyle(theme.muted)
            Button("Pair with your Mac") {}
                .buttonStyle(.glassProminent)
                .tint(theme.accent)
                .foregroundStyle(theme.onAccent)
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(theme.ground)
    }
}

#Preview {
    RootView().themed()
}
