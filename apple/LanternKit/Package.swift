// swift-tools-version: 6.2
// The native Lantern app's core: the protocol the Mac speaks, and (in later milestones) the link and the sync. No SwiftUI and
// no UIKit here, so all of it is tested on the Mac with `swift test`.
import PackageDescription

let package = Package(
    name: "LanternKit",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "LanternKit", targets: ["LanternProtocol", "LanternDesign", "LanternNoise"]),
    ],
    targets: [
        .target(name: "LanternProtocol"),
        .target(name: "LanternDesign"),
        .target(name: "LanternNoise"),
        .testTarget(name: "LanternNoiseTests", dependencies: ["LanternNoise"], resources: [.copy("Fixtures")]),
        .testTarget(name: "LanternDesignTests", dependencies: ["LanternDesign"]),
        .testTarget(name: "LanternProtocolTests", dependencies: ["LanternProtocol"], resources: [.copy("Fixtures")]),
    ]
)
