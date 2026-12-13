import UIKit

/// What this device is called in what the app says: "iPad" on an iPad, else "phone" ("its questions come to this iPad").
var thisDevice: String {
    UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "phone"
}
