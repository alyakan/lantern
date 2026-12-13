import LanternProtocol
import LanternView
import Testing

private func card(answer: Bool = false, canvas: String = "https://claude.ai/artifact/abc", chat: String? = nil, project: String? = "/dev/rayak", projectName: String? = "rayak") -> RemoteWebCard {
    RemoteWebCard(answer: answer, at: 0, canvas: canvas, chat: chat, id: "w1", message: "Build the header from the canvas", project: project, projectName: projectName, title: "Rayak")
}

@Suite struct WebCardsTests {
    @Test func aCanvasCardSaysWhereItRuns() {
        #expect(webCardWhere(card()) == "About a design canvas · in rayak")
    }

    @Test func aCardWithNoProjectAsksForOne() {
        let c = card(canvas: "", project: nil, projectName: nil)
        #expect(webCardWhere(c) == "No design · pick a project to run it in")
        #expect(webCardNeedsProject(c))
    }

    @Test func anAnswerSaysWhichChatItGoesTo() {
        let c = card(answer: true, chat: "Header chat", project: nil, projectName: nil)
        #expect(webCardWhere(c) == "Answers a chat's question · goes to Header chat")
        #expect(!webCardNeedsProject(c))
        #expect(webCardKind(c) == "Web Claude answered")
    }

    @Test func aCardWithAProjectRunsThere() {
        #expect(!webCardNeedsProject(card()))
        #expect(webCardKind(card()) == "Web Claude")
    }

    @Test func anAnswerWithNoKnownChatFallsBackToItsProject() {
        #expect(webCardWhere(card(answer: true)) == "Answers a chat's question · in rayak")
    }
}
