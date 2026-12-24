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
    case "keep": return "You kept the animation"
    default: break
    }
    return "Answered"
}

// MARK: Knobs

/// One knob of a Knobs card (show_knobs): its name, its range, where it started and where it is.
public struct Knob: Equatable, Hashable, Sendable {
    public var id: String
    public var kind: String
    public var min: Double
    public var max: Double
    public var defaultValue: Double
    public var value: Double

    public init(id: String, kind: String = "number", min: Double, max: Double, defaultValue: Double, value: Double) {
        self.id = id
        self.kind = kind
        self.min = min
        self.max = max
        self.defaultValue = defaultValue
        self.value = value
    }
}

/// A plain choice for an animation ("Snappier"): the values it sets, by knob name.
public struct KnobChoice: Equatable, Hashable, Sendable {
    public var label: String
    public var values: [String: Double]

    public init(label: String, values: [String: Double]) {
        self.label = label
        self.values = values
    }
}

/// One animation the card shows by itself: its name, what to watch, the knobs that make it and its plain choices.
public struct KnobAnimation: Equatable, Hashable, Sendable {
    public var name: String
    public var watch: String
    public var knobs: [String]
    public var choices: [KnobChoice]

    public init(name: String, watch: String = "", knobs: [String], choices: [KnobChoice] = []) {
        self.name = name
        self.watch = watch
        self.knobs = knobs
        self.choices = choices
    }
}

public struct KnobsView: Equatable, Sendable {
    public var title: String
    public var app: String
    public var knobs: [Knob]
    /// One line on what to do in the app to see it move.
    public var instructions: String
    /// A few plain words per knob, by name.
    public var hints: [String: String]
    public var animations: [KnobAnimation]
    /// Whether the card can show the app's screen (the app's package answers a picture request).
    public var preview: Bool
    /// The app runs on a device, not on a Simulator: where to watch it when the card can't show it.
    public var device: Bool

    public init(title: String, app: String, knobs: [Knob], instructions: String = "", hints: [String: String] = [:], animations: [KnobAnimation] = [], preview: Bool = false, device: Bool = false) {
        self.title = title
        self.app = app
        self.knobs = knobs
        self.instructions = instructions
        self.hints = hints
        self.animations = animations
        self.preview = preview
        self.device = device
    }

    /// The steps the card goes through: each animation, then the knobs no animation owns as one step of sliders. With no animations
    /// given, the knobs are one step with no name.
    public var steps: [KnobAnimation] {
        var out = animations
        let owned = Set(animations.flatMap(\.knobs))
        let loose = knobs.map(\.id).filter { !owned.contains($0) }
        if !loose.isEmpty { out.append(KnobAnimation(name: animations.isEmpty ? "" : "Other settings", knobs: loose)) }
        return out
    }
}

/// What a Knobs card shows; nil when its input isn't one. A knob with no real range is left out and a value is held in its range.
public func knobsOf(_ input: JSONValue?) -> KnobsView? {
    guard let title = input["title"].string, let app = input["app"].string else { return nil }
    var knobs: [Knob] = []
    for item in input["tweaks"].list {
        guard let id = item["id"].string, let lo = item["min"].number, let hi = item["max"].number, let now = item["value"].number, let start = item["default"].number,
              [lo, hi, now, start].allSatisfy(\.isFinite), hi > lo else { continue }
        knobs.append(Knob(id: id, kind: item["kind"].string ?? "number", min: lo, max: hi, defaultValue: start, value: Swift.min(hi, Swift.max(lo, now))))
    }
    guard !knobs.isEmpty else { return nil }
    let known = Set(knobs.map(\.id))
    let clean = { (text: String?) in (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    var hints: [String: String] = [:]
    if case .object(let map)? = input["hints"] {
        for (id, text) in map where known.contains(id) && !clean(text.string).isEmpty { hints[id] = clean(text.string) }
    }
    var animations: [KnobAnimation] = []
    for item in input["animations"].list {
        let ids = item["knobs"].list.compactMap(\.string).filter { known.contains($0) }
        guard !clean(item["name"].string).isEmpty, !ids.isEmpty else { continue }
        var choices: [KnobChoice] = []
        for c in item["choices"].list {
            guard !clean(c["label"].string).isEmpty, case .object(let map)? = c["values"] else { continue }
            var set: [String: Double] = [:]
            for (id, n) in map where ids.contains(id) { if let n = n.number, n.isFinite { set[id] = n } }
            if !set.isEmpty { choices.append(KnobChoice(label: clean(c["label"].string), values: set)) }
        }
        animations.append(KnobAnimation(name: clean(item["name"].string), watch: clean(item["watch"].string), knobs: ids, choices: choices))
    }
    return KnobsView(title: title, app: app, knobs: knobs, instructions: clean(input["instructions"].string), hints: hints, animations: animations, preview: input["preview"] == .bool(true), device: input["device"] == .bool(true))
}

/// What a Knobs card says where the app's picture would be, when it can't show it.
public func knobNoPicture(device: Bool) -> String {
    "This app can't show its screen here. Watch it \(device ? "on the device running it" : "in the Simulator on your Mac")."
}

/// The most bytes a replay's video may be (the Mac holds it to this before sending it).
public let knobClipBytesMax = 1_500_000

/// A replay's video, if it is one to play: an mp4 by its first bytes and of a sane size. It is handed to a decoder, so it is
/// looked at first even though the Mac has checked it.
public func knobClipData(_ base64: String) -> Data? {
    guard base64.utf8.count <= (knobClipBytesMax + 2) / 3 * 4, let data = Data(base64Encoded: base64), data.count <= knobClipBytesMax,
          data.count > 12, data.dropFirst(4).prefix(4) == Data("ftyp".utf8) else { return nil }
    return data
}

/// The choices an animation offers with "As is" (what the app had when the card opened) first; each says every knob's value.
public func knobChoices(_ animation: KnobAnimation, in view: KnobsView) -> [KnobChoice] {
    guard !animation.choices.isEmpty else { return [] }
    var start: [String: Double] = [:]
    for id in animation.knobs { start[id] = view.knobs.first { $0.id == id }?.value ?? 0 }
    return [KnobChoice(label: "As is", values: start)] + animation.choices.map { KnobChoice(label: $0.label, values: start.merging($0.values) { _, new in new }) }
}

/// Which choice the knobs are on (an index into `knobChoices`), or nil when they are somewhere between: "set by hand".
public func chosenNow(_ choices: [KnobChoice], draft: KnobsDraft) -> Int? {
    choices.firstIndex { choice in
        choice.values.allSatisfy { id, wanted in
            guard let knob = draft.view.knobs.first(where: { $0.id == id }) else { return false }
            return abs(wanted - (draft.value(id) ?? knob.value)) <= Swift.max(1e-9, (knob.max - knob.min) * 0.002)
        }
    }
}

/// How many knobs are not where the card found them.
public func changedCount(_ draft: KnobsDraft) -> Int {
    draft.view.knobs.filter { abs((draft.value($0.id) ?? $0.value) - $0.value) > ($0.max - $0.min) * 0.002 }.count
}

/// What Keep says it will do, in the words of what the person changed.
public func keepWords(_ changed: Int) -> String {
    switch changed {
    case 0: "Keep it as it is"
    case 1: "Use this 1 change"
    default: "Use these \(changed) changes"
    }
}

/// How fine a knob's slider moves: whole numbers over a wide range, hundredths over a narrow one.
public func knobStep(min: Double, max: Double) -> Double {
    max - min > 2 ? 1 : 0.01
}

/// A knob's value as the card writes it, with as many decimals as its step.
public func knobShown(min: Double, max: Double, _ value: Double) -> String {
    String(format: knobStep(min: min, max: max) == 1 ? "%.0f" : "%.2f", value)
}

/// Keep, as Lantern's helper reads it. It carries no values: Lantern asks the app where each knob is.
public let keepAnswer = #"{"choice":"keep"}"#

/// A Knobs card as it is being turned: where each knob is on the card (what the app said last, or what was just asked for).
public struct KnobsDraft: Equatable, Sendable {
    public let view: KnobsView
    private var values: [String: Double]

    public init(view: KnobsView) {
        self.view = view
        values = Dictionary(uniqueKeysWithValues: view.knobs.map { ($0.id, $0.value) })
    }

    public func value(_ id: String) -> Double? {
        values[id]
    }

    /// Turns a knob on the card, held in its range; the value to send, or nil for a knob the card doesn't have or a number that isn't one.
    public mutating func turn(_ id: String, to value: Double) -> Double? {
        guard let knob = view.knobs.first(where: { $0.id == id }), value.isFinite else { return nil }
        let held = Swift.min(knob.max, Swift.max(knob.min, value))
        values[id] = held
        return held
    }

    /// What the app says the knob has now (it clamps to its own range): that is what the card shows.
    public mutating func applied(_ id: String, _ value: Double) {
        guard values[id] != nil, value.isFinite else { return }
        values[id] = value
    }
}
