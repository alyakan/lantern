// swift-tools-version: 6.0
import PackageDescription

/// Live knobs for an app being shaped in Lantern. Everything that does anything is inside `#if DEBUG`: a Release build gets
/// empty shims that return each knob's default, opens no port and advertises nothing (see README.md).
let package = Package(
    name: "LanternTweaks",
    // macOS is declared only so `swift test` runs here; the package is for iOS apps.
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "LanternTweaks", targets: ["LanternTweaks"]),
    ],
    targets: [
        .target(name: "LanternTweaks"),
        .testTarget(name: "LanternTweaksTests", dependencies: ["LanternTweaks"]),
    ]
)
