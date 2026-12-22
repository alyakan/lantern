import LanternTweaks
import SwiftUI

@main
struct ExampleApp: App {
    init() {
        // Debug builds only do anything: in a Release build this is an empty call.
        Tweaks.start()
    }

    var body: some Scene {
        WindowGroup {
            ReadinessScreen()
        }
    }
}
