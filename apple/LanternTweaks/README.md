# LanternTweaks

Tune a running SwiftUI app from Lantern with sliders, with no rebuild. Claude names your app, Lantern shows its knobs as a card on the Mac and the phone, and every move changes the real app on the Simulator or on your iPhone. Replay plays an animation again. A haptic knob buzzes the device. Keep hands the final values back to Claude.

This package is for **Debug builds only**. In a Release build every call is an empty shim: a knob is its default value, and the build contains no listener, no Bonjour service, no token and no network code. (`swift test -c release` checks this, and so does a `strings` check on the built object files.)

Do not add it to an app you ship without keeping it behind `#if DEBUG` or a Debug-only dependency.

## What it opens (read this before you add it)

In a Debug build, `Tweaks.start()` opens one TCP listener. Nothing else.

- **On the Simulator** it listens on `127.0.0.1` only, so only programs on your Mac can reach it. It writes the port and a token to `~/Library/Application Support/Lantern Tweaks/<bundle id>.json` (the folder is mode 0700, the file 0600) so Lantern can find it. Lantern refuses a file that other users can read.
- **On a device** it listens on the local network and advertises a Bonjour service `_lantern-tweaks._tcp` (its text holds only the app id, never the token). The token is printed to the console once at launch. You give Lantern the token yourself (see below). The Mac does not browse Bonjour yet: you give Claude the device's address and port.
- **Who may talk to it.** A connection must prove it knows the token: the app sends a one-time random nonce and the client answers with HMAC-SHA256 of it. The token never crosses the network. Five wrong proofs lock the listener until the app restarts. At most four connections, and a line may not be longer than 16 KiB.
- **Trusted networks only.** The connection is plain TCP and only the Mac proves itself. Someone sitting in the path on the same network could relay a proof they watched and turn knobs. Use a device on your own Wi-Fi, never a shared or public one. Lantern itself only dials this Mac or a private address, and checks the address a name resolves to.
- **What it can do.** Only four things: list the knobs your code declared, set one of them to a number (held inside the range you declared), replay, and say which tagged view is at a spot on the screen. It never runs code from the network, never reads files, and never sends your app's data anywhere.
- **What it says.** Your app's bundle id and name, the knobs (their names, ranges and values), and, for a tapped spot, the name you gave a view with `lanternTag` and the file and line where you wrote it. It says nothing about views you did not tag.

On a device, iOS asks for local network access the first time. Add these to the Debug app's Info.plist:

```
NSLocalNetworkUsageDescription  Lets Lantern tune this debug build.
NSBonjourServices               _lantern-tweaks._tcp
```

## Use it

Add the package to a Debug build (iOS 17 or later), then:

```swift
import LanternTweaks

@main struct MyApp: App {
    init() { Tweaks.start() }          // once, at launch
    var body: some Scene { WindowGroup { ContentView() } }
}

struct ReadinessCard: View {
    @State private var ring = 0.0
    var body: some View {
        let radius = Tweaks.number("Card radius", default: 18, in: 4...32)   // a knob
        let bounce = Tweaks.number("Spring bounce", default: 0.25, in: 0...0.6)
        Card(radius: radius)
            .onTweakReplay { ring = 0; withAnimation(.bouncy(extraBounce: bounce)) { ring = 1 } }   // Replay
            .onTapGesture { Tweaks.playHaptic() }   // buzzes at the "Haptic strength" knob
    }
}
```

`Tweaks.number("name", default:, in:)` returns the default until Lantern turns the knob, and the view redraws when it changes. `Tweaks.haptic()` is a knob for haptic strength (0.1 to 1). There is also a `@Tweak("Card radius", default: 18, in: 4...32)` property wrapper.

Then ask Claude to "show the knobs of com.example.MyApp". Lantern lists the running app's knobs, you move them on the Mac or the phone, and Keep returns the values for Claude to put into the code. If you close the card instead, every knob goes back to where it was.

For a device, give Lantern the token once: put `{"com.example.MyApp": "<token from the console>"}` in `~/Library/Application Support/Lantern Tweaks/tokens.json` (mode 0600), and give Claude the device's local address and port from the console line.

## Name a view, so a tap on a screenshot says what it is

```swift
Ring(progress: progress)
    .lanternTag("Ring")      // Lantern can then say "Ring (ReadinessRing.swift, line 12)"
```

When Claude shows versions of a screen with `show_variations` and says which one is running (`running: {app, variation}`), a tap you make on that picture is asked of the app: the smallest tagged view at that spot is named in the answer. The picture must be a whole-screen screenshot of the simulator, because the spot is taken as a share of the screen. In a Release build `lanternTag` does nothing at all.

## The example app

`Example/` is a small readiness card with four knobs. Build it with `xcodegen generate` in that folder, then run it on a Simulator.

## Tests

`swift test --package-path apple/LanternTweaks` (Debug) and `swift test -c release --package-path apple/LanternTweaks` (the Release build opens nothing).
