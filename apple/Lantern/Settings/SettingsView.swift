import LanternLink
import LanternStore
import LanternView
import SwiftUI

/// The phone's settings: which Mac, how the chats are listed, notifications, and unpairing.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var unpairing = false

    var body: some View {
        @Bindable var home = model.home
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SettingsGroup(label: "Mac") {
                        ValueRow("Name", value: macName)
                        ValueRow("Status", value: status)
                        if case let .connected(welcome, host) = model.state {
                            ValueRow("Lantern", value: welcome.appVersion)
                            ValueRow("Address", value: host)
                        }
                    }
                    SettingsGroup(label: "Chats") {
                        Menu {
                            Picker("List chats by", selection: $home.grouping) {
                                Text("Recent").tag(Grouping.recent)
                                Text("Project").tag(Grouping.project)
                            }
                        } label: {
                            HStack(spacing: 8) {
                                Text("List chats by").foregroundStyle(theme.ink)
                                Spacer(minLength: 8)
                                Text(home.grouping == .project ? "Project" : "Recent").foregroundStyle(theme.muted)
                                Image(systemName: "chevron.up.chevron.down")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(theme.faint)
                            }
                            .font(.lantern(.body))
                            .settingsRow()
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
