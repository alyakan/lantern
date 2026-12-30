import LanternDesign
import LanternLink
import LanternStore
import LanternView
import SwiftUI

/// The phone's settings: its dark theme, which Mac, notifications, and unpairing.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var unpairing = false
    @AppStorage(DarkShade.key) private var shade = DarkShade.warm

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    // First, so the app shows behind the half sheet while a dark is tried.
                    SettingsGroup(label: "Appearance", footer: "The look Lantern has when your \(thisDevice) is in Dark Mode.") {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Dark theme").font(.lantern(.body)).foregroundStyle(theme.ink)
                            Segmented(title: "Dark theme", options: DarkShade.allCases.map { ($0, $0.label) }, selection: $shade)
                        }
                        .padding(.vertical, 6)
                        .settingsRow()
                    }
                    SettingsGroup(label: "Mac") {
                        ValueRow("Name", value: macName)
                        ValueRow("Status", value: status)
                        if case let .connected(welcome, host) = model.state {
                            ValueRow("Lantern", value: welcome.appVersion)
                            ValueRow("Address", value: host)
                        }
                    }
                    SettingsGroup(label: "Notifications", footer: "Your Mac tells you when a chat needs you or finishes. What Claude asks shows in them only if you turn that on in Lantern on your Mac; Apple carries it sealed.") {
                        let line = pushLine(PushCenter.shared.status)
                        Text(line.isEmpty ? "Setting up notifications…" : line)
                            .font(.lantern(.body))
                            .foregroundStyle(theme.ink2)
                            .settingsRow()
                        if PushCenter.shared.status == .denied {
                            Button {
                                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                            } label: {
                                Text("Open Settings").font(.lantern(.body)).foregroundStyle(theme.accentInk).settingsRow()
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    SettingsGroup {
                        ValueRow("Version", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
                    }
                    FootAction(title: "Unpair this \(thisDevice)", note: "Your Mac keeps listing this \(thisDevice) until you remove it there.") { unpairing = true }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 20)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .onChange(of: shade) { _, now in Theme.softenBarTitles(now) }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .confirmationDialog("Unpair from \(macName)?", isPresented: $unpairing, titleVisibility: .visible) {
                Button("Unpair", role: .destructive) {
                    Task {
                        await model.unpair()
                        dismiss()
                    }
                }
            } message: {
                Text("You'll need to scan the Mac's code again to see its chats.")
            }
        }
    }

    private var macName: String {
        if case let .connected(welcome, _) = model.state { return welcome.macName }
        return "Your Mac"
    }

    private var status: String {
        switch model.state {
        case .connected: "Connected"
        case .connecting: "Connecting…"
        case .offline: "Can't reach it"
        case .unpaired: "Not paired"
        }
    }
}
