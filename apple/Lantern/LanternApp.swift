import LanternLink
import LanternStore
import LanternTweaks
import SwiftUI
import UIKit

@main
struct LanternApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model: AppModel
    @Environment(\.scenePhase) private var phase

    init() {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        #if DEBUG
            // A Debug build can be tuned from Lantern while it runs (the chat's motion is knobs: ChatMotion.swift). Never in Release.
            Tweaks.start()
            // Screenshots and previews: a made-up Mac, with nothing dialled (see Fixtures.swift).
            if let fixture = Fixture.requested {
                _model = State(initialValue: fixture.model(appVersion: version))
                return
            }
        #endif
        _model = State(initialValue: AppModel(
            transport: WebSocketTransport(), store: KeychainMacStore(), discovery: BonjourDiscovery(),
            deviceName: UIDevice.current.name, appVersion: version, outboxFile: FileOutbox.appURL,
            outboxLocked: { !UIApplication.shared.isProtectedDataAvailable }
        ))
    }

    /// What the lock-screen card depends on, as one value to watch.
    private var liveKey: String {
        let busy = model.sync.state.chats.contains { $0.status == .working || $0.status == .needsYou }
        return "\(model.state):\(busy):\(phase == .active)"
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .themed()
                .environment(model)
                .environment(PushCenter.shared)
                .task {
                    #if DEBUG
                        // `-slowmo 0.1`: every animation at a tenth of its speed, to photograph the frames in between.
                        if let at = CommandLine.arguments.firstIndex(of: "-slowmo"), at + 1 < CommandLine.arguments.count,
                           let speed = Float(CommandLine.arguments[at + 1]) {
                            try? await Task.sleep(for: .milliseconds(300))
                            for scene in UIApplication.shared.connectedScenes {
                                (scene as? UIWindowScene)?.windows.forEach { $0.layer.speed = speed }
                            }
                        }
                        // `-heartbeat`: the main thread stamps a file each half second, so a script can tell a screen that hangs in
                        // layout (the stamp stops) from one that is only slow. See apple/scripts/check-fixtures-respond.sh.
                        if CommandLine.arguments.contains("-heartbeat") {
                            let file = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("heartbeat")
                            Task { @MainActor in
                                while !Task.isCancelled {
                                    try? "\(Date().timeIntervalSince1970)".write(to: file, atomically: true, encoding: .utf8)
                                    try? await Task.sleep(for: .milliseconds(500))
                                }
                            }
                        }
                        if Fixture.requested == .live { LiveCenter.shared.showSample() }
                        if Fixture.requested != nil { return }
                    #endif
                    PushCenter.shared.start(model)
                    LiveCenter.shared.start(model)
                    await model.start()
                }
                // The lock-screen card is looked at whenever the connection, the chats' states or the app's place changes.
                .onChange(of: liveKey, initial: true) {
                    #if DEBUG
                        if Fixture.requested != nil { return }
                    #endif
                    LiveCenter.shared.look(foreground: phase == .active)
                }
                .onChange(of: phase) { _, now in
                    #if DEBUG
                        if Fixture.requested != nil { return }
                    #endif
                    model.setForeground(now == .active)
                    if now == .active { PushCenter.shared.recheck() }
                }
                // Started before the phone was first unlocked, the messages kept for the Mac couldn't be read: they are now.
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
                    Task { await model.sync.restoreHeld() }
                }
        }
    }
}
