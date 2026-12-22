import Foundation
import LanternProtocol

// "Shape it live" on the phone: the Variations card Claude shows (show_variations on Lantern's MCP server; the Mac names it
// "Variations"), and what the user answers. Pictures are not in the card's input: each one is fetched by its index. The answer is
// a line of JSON the Mac checks again (src-tauri/src/shape.rs); a card is never answered with Allow or Deny.
// Mirrors src/lib/shape.ts.

/// What the Mac names the cards of show_variations and show_knobs. Never real tools, so no rule can answer them.
public let variationsTool = "Variations"
public let knobsTool = "Knobs"

/// Whether a prompt is one of these cards: answered with its own choice, shown in the chat, never docked or swiped.
public func isShapeCard(_ toolName: String) -> Bool {
    toolName == variationsTool || toolName == knobsTool
}

public struct Version: Equatable, Hashable, Sendable {
    public var label: String
    public var note: String
    /// The picture's size in pixels as the Mac shrank it (0: unknown).
    public var width: Double
    public var height: Double

    public init(label: String, note: String = "", width: Double = 0, height: Double = 0) {
        self.label = label
        self.note = note
        self.width = width
        self.height = height
    }

    public var size: CGSize { CGSize(width: width, height: height) }
}

public struct VariationsView: Equatable, Sendable {
    public var title: String
    public var versions: [Version]

    public init(title: String, versions: [Version]) {
        self.title = title
        self.versions = versions
    }
}

/// What a Variations card shows; nil when its input isn't one (2 to 4 versions, each with a label).
public func variationsOf(_ input: JSONValue?) -> VariationsView? {
    guard let title = input["title"].string else { return nil }
    let items = input["variations"].list
    guard (2 ... 4).contains(items.count) else { return nil }
    var versions: [Version] = []
    for item in items {
        guard let label = item["label"].string else { return nil }
        versions.append(Version(label: label, note: item["note"].string ?? "", width: item["width"].number ?? 0, height: item["height"].number ?? 0))
    }
    return VariationsView(title: title, versions: versions)
}

/// Where a picture of `image` is drawn when it is fitted, whole and centred, into `container` (the blank bands are not the picture).
public func fittedRect(container: CGSize, image: CGSize) -> CGRect {
    guard container.width > 0, container.height > 0, image.width > 0, image.height > 0 else { return .zero }
    let scale = min(container.width / image.width, container.height / image.height)
    let size = CGSize(width: image.width * scale, height: image.height * scale)
    return CGRect(x: (container.width - size.width) / 2, y: (container.height - size.height) / 2, width: size.width, height: size.height)
}

/// A spot on one picture: which one, and where (0 to 1 from its top left).
public struct TapPoint: Equatable, Sendable, Codable {
    public var variation: Int
    public var x: Double
    public var y: Double
}

/// Where a tap at `at` (in the container's own coordinates) lands on the picture fitted into it, as 0 to 1 from the top left; nil for
/// a tap on the blank bands, outside the container, or with no size to go by.
public func tapPoint(container: CGSize, image: CGSize, at: CGPoint) -> (x: Double, y: Double)? {
    let rect = fittedRect(container: container, image: image)
    guard rect.width > 0, rect.height > 0, at.x.isFinite, at.y.isFinite, rect.contains(at) else { return nil }
    let round3 = { (v: Double) in (v * 1000).rounded() / 1000 }
    return (round3((at.x - rect.minX) / rect.width), round3((at.y - rect.minY) / rect.height))
}

public enum VariationsChoice: String, Sendable, Codable {
    case use, mix, none
}

/// A Variations card as it is being answered: the version on show, the spot pointed at and the note.
public struct VariationsDraft: Equatable, Sendable {
    public let view: VariationsView
    public private(set) var shown = 0
    public private(set) var point: TapPoint?
    public var note = ""
    /// Why a Mix didn't go (it needs words).
    public private(set) var hint: String?

    public init(view: VariationsView) {
        self.view = view
    }

    public mutating func show(_ index: Int) {
        if view.versions.indices.contains(index) { shown = index }
    }

    /// A tap on version `version`'s picture: it is the one on show and the spot is where it landed (a tap off the picture does nothing).
    public mutating func tap(version: Int, container: CGSize, image: CGSize, at: CGPoint) {
        guard view.versions.indices.contains(version), let spot = tapPoint(container: container, image: image, at: at) else { return }
        shown = version
        point = TapPoint(variation: version, x: spot.x, y: spot.y)
    }

    public mutating func clearPoint() {
        point = nil
    }

    /// The answer to send, or nil (and a hint) for a Mix with nothing said.
    public mutating func answer(_ choice: VariationsChoice) -> String? {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if choice == .mix, words.isEmpty {
            hint = "Say what to mix, like “B's rows with C's corners”."
            return nil
        }
        hint = nil
        var out: [String: Any] = ["choice": choice.rawValue]
        if choice == .use { out["index"] = shown }
        if !words.isEmpty { out["note"] = words }
        if let point { out["point"] = ["variation": point.variation, "x": point.x, "y": point.y] }
        guard let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }
}

/// What a saved answer says, for the card's line once it is answered.
public func answerWords(_ saved: String?, labels: [String]) -> String {
    guard let saved, let object = (try? JSONSerialization.jsonObject(with: Data(saved.utf8))) as? [String: Any] else { return "Answered" }
    switch object["choice"] as? String {
    case "use":
        if let i = object["index"] as? Int, labels.indices.contains(i) { return "You picked \(labels[i])" }
    case "mix": return "You asked for a mix"
    case "none": return "You picked none of these"
    default: break
    }
    return "Answered"
}
