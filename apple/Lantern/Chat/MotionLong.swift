#if DEBUG
    import LanternProtocol
    import LanternStore
    import LanternSync
    import LanternView
    import SwiftUI
    import UIKit

    /// A chat as heavy as a real one, for checking the button to the latest reply: hundreds of rows of markdown, code, tables, pictures
    /// and runs of steps. `-fixture chat -at motion-long` scrolls to the top and waits for a tap, `-at motion-long-jump` taps the button
    /// itself, and `-at motion-long-stream` taps it early in a reply that is still streaming. `-probeTurns 150` makes it longer. With
    /// `-probe` the transcript is recorded (ScrollRecorder). Debug builds only.
    extension MotionDemo {
        static func longChat(
            _ base: ChatView, sync: LanternStore.Sync, slot: String, status: (ChatStatus) -> Void, scrollUp: () -> Void, tapPill: () -> Void
        ) async {
            let turns = UserDefaults.standard.object(forKey: "probeTurns") == nil ? 90 : UserDefaults.standard.integer(forKey: "probeTurns")
            status(Fixture.at == "motion-long-stream" ? .working : .idle)
            var long = base
            long.items = filler(turns) + base.items
            long.hidden = 640
            sync.pretend(long, for: slot)
            func pause(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
            await pause(3)
            scrollUp()
            await pause(1)
            let rows = timeline(long.items).count
            guard Fixture.at == "motion-long-stream" else {
                let jumps = Fixture.at == "motion-long-jump"
                // (A slowed glide is recorded to its end.)
                ScrollRecorder.shared.start("\(rows) rows", seconds: jumps ? max(4, Motion.slow) : 20)
                await pause(0.3)
                if jumps { tapPill() }
                return
            }
            var seq = long.seq
            for n in 0 ..< 600 {
                // Pushed as the Mac's events are, so it is drawn as a live reply is. A new block every 300 words, so a long stream
                // stays as light to draw as a short one.
                seq += 1
                let word = n % 24 == 23 ? "\n\n" : n % 8 == 7 ? "again\n" : "retry "
                sync.apply(.pushed(.event(.init(event: .textDelta(.init(blockId: "ls\(n / 300)", text: word)), seq: seq, slot: slot))))
                ScrollRecorder.shared.note("word \(n)")
                if n == 20 { ScrollRecorder.shared.start("\(rows) rows, streaming", seconds: 4) }
                if n == 24 { tapPill() }
                await pause(0.035)
            }
        }

        private static func filler(_ turns: Int) -> [Item] {
            let picture = FileManager.default.temporaryDirectory.appendingPathComponent("long.png")
            try? UIGraphicsImageRenderer(size: CGSize(width: 800, height: 600)).pngData { context in
                UIColor.systemTeal.setFill()
                context.fill(CGRect(x: 0, y: 0, width: 800, height: 600))
            }.write(to: picture)
            let replies = [
                "The retry loop now waits longer each time.",
                "## What I changed\n\nI read the three files that build the request, and the header is added in one place only, so the change is small and stays inside the client. The old behaviour is still there behind a flag, and four tests cover the schedule.\n\n- `fetchJson.swift` waits 200, 400 and 800 ms\n- a 4xx answer fails at once\n- the upload helper is **not** touched yet\n\nWant me to wire the same schedule into it?",
                "Here is the schedule:\n\n| Try | Wait | Jitter |\n| --- | --- | --- |\n| 1 | 200 ms | 20 ms |\n| 2 | 400 ms | 40 ms |\n| 3 | 800 ms | 80 ms |\n\nAfter that it gives up and shows the error.",
                "```swift fetchJson.swift:12\nfor attempt in 0 ... retries {\n    do { return try await load(url) }\n    catch where attempt < retries {\n        try await sleep(backoff(attempt))\n    }\n}\nthrow LinkError.gaveUp\n```\n\nThat is the whole loop.",
                "1. Run the tests.\n2. Open the branch on the phone.\n3. Tell me what you see when the Mac sleeps halfway through a reply.\n\n> The link comes back by itself within a few seconds.",
            ]
            var items: [Item] = []
            for n in 0 ..< turns {
                var you = UserItem(id: "lu\(n)", text: n % 4 == 0 ? "Question \(n): here is what I see on the phone when it wakes. Can you look at the upload helper too, and keep the old behaviour behind a flag?" : "Question \(n): and the tests?", at: 0, sentBy: nil)
                if n % 7 == 3 { you.thumbs = [picture.absoluteString]; you.images = 1 }
                items.append(.user(you))
                for k in 0 ..< (n % 3) + 1 {
                    var step = StepItem(id: "lt\(n)-\(k)", name: k == 1 ? "Edit" : "Read", summary: "fetchJson.swift")
                    step.done = true
                    if k == 1 { step.edits = [FileEdit(path: "apple/Lantern/Net/fetchJson.swift", created: false, added: 31, removed: 6)] }
                    items.append(.step(step))
                }
                items.append(.assistant(AssistantItem(id: "la\(n)", text: "\(n). " + replies[(n * 7) % replies.count], streaming: false)))
                items.append(.turn(TurnItem(id: "le\(n)", isError: false, result: "ok", durationMs: 9000)))
            }
            return items
        }
    }

    /// Every display frame of the transcript, written to Documents/probe.csv: where it is on screen, where it is set, where its foot
    /// is, and whether a finger is on it. Launch with `-probe`; `-probeStall 300` also holds every frame up by that many milliseconds,
    /// which is a screen that draws only a few a second. Debug builds only.
    @MainActor
    final class ScrollRecorder: NSObject {
        static let shared = ScrollRecorder()
        private var link: CADisplayLink?
        private weak var scroll: UIScrollView?
        private var lines: [String] = []
        private var from: CFTimeInterval = 0
        private var seconds = 0.0
        private let stall = UserDefaults.standard.double(forKey: "probeStall") / 1000

        private var at: Double { CACurrentMediaTime() - from }

        func note(_ text: String) {
            if from > 0, at <= seconds { lines.append(String(format: "@%.4f %@", at, text)) }
        }

        func start(_ label: String, seconds: Double) {
            guard ProcessInfo.processInfo.arguments.contains("-probe") else { return }
            let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
            var found: UIScrollView?
            func walk(_ view: UIView) {
                if let s = view as? UIScrollView, !(s is UITextView), s.contentSize.height > (found?.contentSize.height ?? 0) { found = s }
                view.subviews.forEach(walk)
            }
            window.map(walk)
            scroll = found
            lines = ["# \(label)", "t,shown,set,foot,tracking,height"]
            from = CACurrentMediaTime()
            self.seconds = seconds
            link?.invalidate()
            link = CADisplayLink(target: self, selector: #selector(tick))
            link?.add(to: .main, forMode: .common)
        }

        @objc private func tick() {
            if let s = scroll {
                let shown = s.layer.presentation()?.bounds.origin.y ?? s.contentOffset.y
                let foot = s.contentSize.height + s.adjustedContentInset.bottom - s.bounds.height
                lines.append(String(format: "%.4f,%.1f,%.1f,%.1f,%d,%.1f", at, shown, s.contentOffset.y, foot, s.isTracking ? 1 : 0, s.contentSize.height))
            }
            guard at > seconds else {
                if stall > 0 { Thread.sleep(forTimeInterval: stall) }
                return
            }
            link?.invalidate()
            let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try? lines.joined(separator: "\n").write(to: folder.appendingPathComponent("probe.csv"), atomically: true, encoding: .utf8)
        }
    }
#endif
