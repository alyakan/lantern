#if DEBUG
import CoreGraphics
import Foundation
import Testing
@testable import LanternTweaks

@MainActor
@Suite("Naming the view under a tap")
struct TagTests {
    private let screen = CGSize(width: 400, height: 800)

    private func registry() -> TagRegistry {
        let tags = TagRegistry()
        tags.screen = { CGSize(width: 400, height: 800) }
        // A card, with a ring inside it, with the number inside the ring.
        tags.set(id: UUID(), name: "Card", file: "App/ReadinessCard.swift", line: 30, frame: CGRect(x: 40, y: 200, width: 320, height: 400))
        tags.set(id: UUID(), name: "Ring", file: "App/ReadinessRing.swift", line: 12, frame: CGRect(x: 80, y: 260, width: 240, height: 240))
        tags.set(id: UUID(), name: "Number", file: "App/ReadinessRing.swift", line: 20, frame: CGRect(x: 160, y: 350, width: 80, height: 60))
        return tags
    }

    @Test func aTapIsTheSmallestTaggedViewThatContainsIt() throws {
        let tags = registry()
        // 0.5, 0.45 is (200, 360): in the number, the ring and the card.
        #expect(try #require(tags.hit(x: 0.5, y: 0.45)).name == "Number")
        // (100, 300): in the ring and the card.
        #expect(try #require(tags.hit(x: 0.25, y: 0.375)).name == "Ring")
        // (60, 220): only in the card.
        #expect(try #require(tags.hit(x: 0.15, y: 0.275)).name == "Card")
    }

    @Test func aTapOnNothingTaggedNamesNothing() {
        let tags = registry()
        #expect(tags.hit(x: 0.01, y: 0.01) == nil)
        #expect(tags.hit(x: 0.5, y: 0.95) == nil)
        // Off the screen or not a number: never a view.
        #expect(tags.hit(x: 1.5, y: 0.5) == nil)
        #expect(tags.hit(x: .nan, y: 0.5) == nil)
        #expect(TagRegistry().hit(x: 0.5, y: 0.5) == nil)
    }

    @Test func aViewThatLeftTheScreenIsForgotten() throws {
        let tags = TagRegistry()
        tags.screen = { CGSize(width: 400, height: 800) }
        let id = UUID()
        tags.set(id: id, name: "Ring", file: "a.swift", line: 1, frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        #expect(tags.hit(x: 0.5, y: 0.5)?.name == "Ring")
        tags.remove(id: id)
        #expect(tags.hit(x: 0.5, y: 0.5) == nil)
    }

    @Test func aMovedViewIsWhereItIsNow() throws {
        let tags = TagRegistry()
        tags.screen = { CGSize(width: 400, height: 800) }
        let id = UUID()
        tags.set(id: id, name: "Ring", file: "a.swift", line: 1, frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        tags.set(id: id, name: "Ring", file: "a.swift", line: 1, frame: CGRect(x: 300, y: 700, width: 100, height: 100))
        #expect(tags.hit(x: 0.1, y: 0.05) == nil)
        #expect(tags.hit(x: 0.9, y: 0.9)?.name == "Ring")
    }

    @Test func hitAsksTheRegistryAndSaysNameFileAndLine() throws {
        let tags = registry()
        let reply = TweakWire.reply(to: Data(#"{"op":"hit","x":0.25,"y":0.375}"#.utf8), store: TweakStore(), tags: tags)
        let object = try #require(try JSONSerialization.jsonObject(with: reply) as? [String: Any])
        #expect(object["ok"] as? Bool == true)
        let hit = try #require(object["hit"] as? [String: Any])
        #expect(hit["name"] as? String == "Ring" && hit["file"] as? String == "App/ReadinessRing.swift" && hit["line"] as? Int == 12)
    }

    @Test func hitWithNothingThereIsOkAndNull() throws {
        let reply = TweakWire.reply(to: Data(#"{"op":"hit","x":0.01,"y":0.01}"#.utf8), store: TweakStore(), tags: registry())
        let object = try #require(try JSONSerialization.jsonObject(with: reply) as? [String: Any])
        #expect(object["ok"] as? Bool == true)
        #expect(object["hit"] is NSNull)
    }

    @Test func hitNeedsTwoNumbers() throws {
        for line in [#"{"op":"hit"}"#, #"{"op":"hit","x":0.5}"#] {
            let reply = TweakWire.reply(to: Data(line.utf8), store: TweakStore(), tags: registry())
            let object = try #require(try JSONSerialization.jsonObject(with: reply) as? [String: Any])
            #expect(object["ok"] as? Bool == false)
        }
    }

    @Test func aLongNameOrFileIsCutSoItCannotFloodTheCard() {
        let tags = TagRegistry()
        tags.screen = { CGSize(width: 100, height: 100) }
        tags.set(id: UUID(), name: String(repeating: "n", count: 500), file: String(repeating: "f", count: 500), line: 1, frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        let hit = tags.hit(x: 0.5, y: 0.5)
        #expect(hit?.name.count == TagRegistry.nameMax)
        #expect(hit?.file.count == TagRegistry.fileMax)
    }
}
#endif
