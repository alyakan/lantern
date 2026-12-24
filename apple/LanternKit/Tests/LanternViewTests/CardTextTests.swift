import Foundation
import LanternProtocol
import Testing

@testable import LanternView

private struct Example: Decodable {
    let name: String
    let tool: String
    let input: JSONValue
    let text: String
}

@Suite("A card's words, copied")
struct CardTextTests {
    @Test("gives what the Mac gives for the same request")
    func shared() throws {
        let path = #filePath.components(separatedBy: "/apple/")[0] + "/src/lib/cardText.examples.json"
        let examples = try JSONDecoder().decode([Example].self, from: Data(contentsOf: URL(fileURLWithPath: path)))
        #expect(examples.count > 8)
        for e in examples {
            #expect(cardText(e.tool, e.input) == e.text, "\(e.name)")
        }
    }

    @Test("reads an approval by either of its names")
    func approvalNames() {
        let input = JSONValue.object(["action": .string("Merge"), "details": .string("Into main")])
        #expect(cardText("mcp__lantern__request_approval", input) == "Merge\nInto main")
    }

    @Test("says so when a preview is not the whole change")
    func unreadable() {
        #expect(cardText("AskUserQuestion", nil) == "")
        #expect(cardText("Bash", nil) == "Claude wants to run")
    }
}
