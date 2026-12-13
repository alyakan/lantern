// swift-tools-version: 6.2
import PackageDescription

/// What runs on the main actor by default: the link and everything above it reason like the React Native app's single
/// thread did (generation counters, a session swapped while a try was in flight), and the work in them is small.
let mainActor: [SwiftSetting] = [.defaultIsolation(MainActor.self)]

let package = Package(
    name: "LanternKit",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "LanternKit", targets: ["LanternProtocol", "LanternDesign", "LanternNoise", "LanternLink", "LanternSync", "LanternStore", "LanternView", "LanternLive"]),
        /// The lock-screen card alone, for the widget extension (nothing else of the app's goes in it).
        .library(name: "LanternLive", targets: ["LanternLive"]),
        /// Saffron & Ink's colours, for the widget extension's card.
        .library(name: "LanternDesign", targets: ["LanternDesign"]),
    ],
    targets: [
        .target(name: "LanternProtocol"),
        .target(name: "LanternDesign"),
        /// What the lock-screen card says, from the props the Mac pushes: shared by the app and its widget extension.
        .target(name: "LanternLive"),
        .target(name: "LanternNoise"),
        .target(name: "LanternLink", dependencies: ["LanternNoise", "LanternProtocol"], swiftSettings: mainActor),
        /// The phone's picture of its Mac: pure values, built from what the Mac sends (the React Native app's sync/reducer.ts).
        .target(name: "LanternSync", dependencies: ["LanternProtocol"]),
        /// What the screens say, worked out from the state as pure values (the React Native app's view/*.ts).
        .target(name: "LanternView", dependencies: ["LanternProtocol", "LanternSync", "LanternLive"]),
        .target(name: "LanternStore", dependencies: ["LanternLink", "LanternSync", "LanternView", "LanternProtocol"], swiftSettings: mainActor),
        /// The fake Mac and the Mac's recorded handshakes (written by src-tauri's secure.rs tests), for the tests above.
        .target(
            name: "LanternTestSupport",
            dependencies: ["LanternNoise", "LanternLink", "LanternProtocol"],
            resources: [.copy("Resources/noise-vectors.json")],
            swiftSettings: mainActor
        ),
        .testTarget(name: "LanternNoiseTests", dependencies: ["LanternNoise", "LanternTestSupport"], resources: [.copy("Fixtures")]),
        .testTarget(name: "LanternLinkTests", dependencies: ["LanternLink", "LanternTestSupport"], swiftSettings: mainActor),
        .testTarget(name: "LanternStoreTests", dependencies: ["LanternStore", "LanternLink", "LanternSync", "LanternView", "LanternProtocol", "LanternTestSupport"], swiftSettings: mainActor),
        .testTarget(name: "LanternViewTests", dependencies: ["LanternView", "LanternProtocol", "LanternSync", "LanternLive"]),
        .testTarget(name: "LanternSyncTests", dependencies: ["LanternSync", "LanternProtocol"]),
        .testTarget(name: "LanternDesignTests", dependencies: ["LanternDesign"]),
        .testTarget(name: "LanternLiveTests", dependencies: ["LanternLive"]),
        .testTarget(name: "LanternProtocolTests", dependencies: ["LanternProtocol"], resources: [.copy("Fixtures")]),
    ]
)
