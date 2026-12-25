import LanternStore
import LanternView
import SwiftUI

/// The foot of an iPad's sidebar, put under each page of it: usage and Settings at the left, and New chat's circle at the right, where a
/// phone's tab bar has it.
struct SidebarFoot: View {
    let startNew: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var settings = false
    #if DEBUG
        @State private var usage = Fixture.requested == .usage
    #else
        @State private var usage = false
    #endif

    var body: some View {
        HStack(spacing: 4) {
            Button { settings = true } label: {
                Image(systemName: "gearshape")
                    .font(.system(size: 18))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .hoverEffect(.highlight)
            .keyboardShortcut(",", modifiers: .command)
            .accessibilityLabel("Settings")
            if let t = tightest(plan: model.sync.state.plan, providers: model.sync.state.providerUsage, now: Int(Date().timeIntervalSince1970 * 1000)) {
                Button { usage = true } label: {
                    UsagePill(t: t).frame(height: 44).contentShape(Rectangle())
                }
                .hoverEffect(.highlight)
            }
            Spacer(minLength: 0)
            Button(action: startNew) {
                Image(systemName: "plus")
                    .font(.system(size: 20, weight: .medium))
                    .frame(width: 48, height: 48)
                    .contentShape(Circle())
            }
            .glassEffect(.regular.interactive(), in: .circle)
            .keyboardShortcut("n", modifiers: .command)
            .accessibilityLabel("New chat")
        }
        .buttonStyle(.plain)
        .foregroundStyle(theme.ink)
        .padding(.leading, 8)
        .padding(.trailing, 16)
        .padding(.vertical, 8)
        // Rows go under it whole: they fade just over it instead of showing through.
        .background(alignment: .top) {
            theme.ground.ignoresSafeArea()
                .overlay(alignment: .top) {
                    LinearGradient(colors: [theme.ground.opacity(0), theme.ground], startPoint: .top, endPoint: .bottom)
                        .frame(height: 16)
                        .offset(y: -16)
                }
        }
        .sheet(isPresented: $settings) {
            SettingsView().themed().environment(model)
                .halfOrFullSheet()
        }
        .sheet(isPresented: $usage) {
            UsageSheet().themed().environment(model)
                .halfOrFullSheet()
        }
    }
}
