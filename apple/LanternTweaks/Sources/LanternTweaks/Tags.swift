import SwiftUI

// Naming a view so Lantern can say what a tapped spot on a screenshot is. In a Debug build a tagged view tells `TagRegistry` where
// it is on screen; asked "what is at x, y?", the registry answers with the smallest tagged view there. In any other build
// `lanternTag` returns the view untouched: no registry, no frame tracking, nothing to ask.

public extension View {
    /// Names this view for Lantern's tap-to-point. `name` is what Lantern shows; the file and line say where it is written (they are
    /// filled in for you).
    func lanternTag(_ name: String, file: String = #fileID, line: Int = #line) -> some View {
        #if DEBUG
            modifier(LanternTagModifier(name: name, file: file, line: line))
        #else
            self
        #endif
    }
}

#if DEBUG
/// What a tap landed on.
struct TagHit: Equatable {
    let name: String
    let file: String
    let line: Int
}

/// Where every tagged view that is on screen is right now. Only the main actor touches it.
@MainActor
final class TagRegistry {
    static let shared = TagRegistry()

    /// What Lantern is shown is cut to this, so a tag cannot flood the card.
    static let nameMax = 80
    static let fileMax = 200

    private struct Entry {
        let order: Int
        let name: String
        let file: String
        let line: Int
        let frame: CGRect
    }

    private var entries: [UUID: Entry] = [:]
    private var counter = 0

    /// The size of the screen the frames are measured in. A tap is normalised against it.
    var screen: @MainActor () -> CGSize = { TagRegistry.mainWindowSize() }

    init() {}

    func set(id: UUID, name: String, file: String, line: Int, frame: CGRect) {
        let order = entries[id]?.order ?? { counter += 1; return counter }()
        entries[id] = Entry(order: order, name: name, file: file, line: line, frame: frame)
    }

    func remove(id: UUID) { entries[id] = nil }

    /// The smallest tagged view that contains the point (0 to 1 across, 0 to 1 down the screen); the newer one when two are the same size.
    func hit(x: Double, y: Double) -> TagHit? {
        guard x.isFinite, y.isFinite, (0...1).contains(x), (0...1).contains(y) else { return nil }
        let size = screen()
        guard size.width > 0, size.height > 0 else { return nil }
        let point = CGPoint(x: x * size.width, y: y * size.height)
        let best = entries.values
            .filter { $0.frame.contains(point) }
            .min { a, b in
                let (areaA, areaB) = (a.frame.width * a.frame.height, b.frame.width * b.frame.height)
                return areaA != areaB ? areaA < areaB : a.order > b.order
            }
        guard let best else { return nil }
        return TagHit(name: String(best.name.prefix(Self.nameMax)), file: String(best.file.prefix(Self.fileMax)), line: best.line)
    }

    private static func mainWindowSize() -> CGSize {
        #if canImport(UIKit)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first
        return window?.bounds.size ?? .zero
        #else
        return .zero
        #endif
    }
}

private struct LanternTagModifier: ViewModifier {
    let name: String
    let file: String
    let line: Int
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .background(
                GeometryReader { proxy in
                    let frame = proxy.frame(in: .global)
                    Color.clear
                        .onAppear { TagRegistry.shared.set(id: id, name: name, file: file, line: line, frame: frame) }
                        .onChange(of: frame) { _, now in TagRegistry.shared.set(id: id, name: name, file: file, line: line, frame: now) }
                        .onDisappear { TagRegistry.shared.remove(id: id) }
                }
            )
    }
}
#endif
