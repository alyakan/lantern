import LanternLink
import LanternStore
import LanternView
import SwiftUI

/// The phone's settings: which Mac, how Home groups chats, and unpairing.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var unpairing = false

    var body: some View {
        @Bindable var home = model.home
        NavigationStack {
            Form {
                Section("Mac") {
                    LabeledContent("Name", value: macName)
                    LabeledContent("Status", value: status)
                    if case let .connected(welcome, host) = model.state {
                        LabeledContent("Lantern", value: welcome.appVersion)
                        LabeledContent("Address", value: host)
                    }
                }
                Section("Home") {
                    Picker("Group chats", selection: $home.grouping) {
                        Text("Recent").tag(Grouping.recent)
                        Text("By project").tag(Grouping.project)
                    }
                }
                Section {
                    Button("Unpair this \(thisDevice)", role: .destructive) { unpairing = true }
                } footer: {
                    Text("Your Mac keeps listing this \(thisDevice) until you remove it there.")
                }
                Section {
                    LabeledContent("Version", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.ground)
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
