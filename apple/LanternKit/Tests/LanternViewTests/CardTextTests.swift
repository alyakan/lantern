import Foundation
import LanternProtocol
import LanternSync
import Testing

@testable import LanternView

private struct Example: Decodable {
    let name: String
    let tool: String
    /// What the Mac calls the chat's provider, when another agent asks (RemoteChat.provider).
    let chat: String?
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
            #expect(cardText(e.tool, e.input, chatProvider: e.chat) == e.text, "\(e.name)")
        }
    }

    @Test("never takes a request's own word for which agent asks")
    func whichAgent() {
        let input = JSONValue.object(["provider": .string("codex"), "command": .string("make"), "cwd": .string("/p")])
        // A Claude chat, and an endpoint of the user's (Claude Code underneath, its chat named for the endpoint).
        for chat in [nil, "My PC"] {
            #expect(cardText("Bash", input, chatProvider: chat) == "Claude wants to run\nmake\ncwd: /p\nprovider: codex")
        }
        #expect(cardText("Bash", input, chatProvider: "Codex") == "Allow Bash?\nmake\nRuns in: /p")
    }

    @Test("finds the chat that asked, waiting or already decided")
    func askingChat() {
        func chat(_ slot: String, _ provider: String?) -> RemoteChat {
            RemoteChat(activeAt: 0, lastSeq: 0, provider: provider, slot: slot, status: .idle, title: slot)
        }
        var state = SyncState()
        state.chats = [chat("a", nil), chat("b", "Codex"), chat("c", "Gemini")]
        state.waiting = [Waiting(at: 0, requestId: "codex-1", slot: "b", toolName: "Bash")]
        var view = LanternSync.ChatView()
        view.items = [.prompt(PromptItem(id: "g-1", toolName: "Bash", input: nil, state: .allowed, by: nil))]
        state.views = ["c": view]
        #expect(providerAsking(state, "codex-1") == "Codex")
        #expect(providerAsking(state, "g-1") == "Gemini")
        #expect(providerAsking(state, "nobody") == nil)
    }

    @Test("reads an approval by either of its names")
    func approvalNames() {
        let input = JSONValue.object(["action": .string("Merge"), "details": .string("Into main")])
        #expect(cardText("mcp__lantern__request_approval", input, chatProvider: nil) == "Merge\nInto main")
    }

    @Test("says so when a preview is not the whole change")
    func unreadable() {
        #expect(cardText("AskUserQuestion", nil, chatProvider: nil) == "")
        #expect(cardText("Bash", nil, chatProvider: nil) == "Claude wants to run")
    }
}
