import LanternLink
import LanternStore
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
            // Screenshots and previews: a made-up Mac, with nothing dialled (see Fixtures.swift).
            if let fixture = Fixture.requested {
                _model = State(initialValue: fixture.model(appVersion: version))
                return
            }
        #endif
        _model = State(initialValue: AppModel(
            transport: WebSocketTransport(), store: KeychainMacStore(), discovery: BonjourDiscovery(),
            deviceName: UIDevice.current.name, appVersion: version
        ))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .themed()
                .environment(model)
                .environment(PushCenter.shared)
                .task {
                    #if DEBUG
                        if Fixture.requested != nil { return }
                    #endif
                    PushCenter.shared.start(model)
                    await model.start()
                }
                .onChange(of: phase) { _, now in
                    #if DEBUG
                        if Fixture.requested != nil { return }
                    #endif
                    model.setForeground(now == .active)
                    if now == .active { PushCenter.shared.recheck() }
                }
        }
    }
}
