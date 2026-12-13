import LanternProtocol
import LanternView
import Testing

@Suite struct ArtifactsTests {
    private func row(_ name: String, _ kind: String, _ modified: Double) -> JSONValue {
        .object(["name": .string(name), "kind": .string(kind), "modified": .number(modified), "size": .number(3)])
    }

    @Test func theListKeepsWellFormedRowsNewestFirst() {
        let list = artifactList(.array([
            row("old.md", "markdown", 1),
            row("maps/new.html", "html", 9),
            row("../secret.md", "markdown", 99),
            row("/etc/passwd", "markdown", 99),
            row("a//b.md", "markdown", 99),
            row("x.pdf", "pdf", 99),
            .object(["name": .number(4), "kind": .string("html")]),
            .null,
        ]))
        #expect(list.map(\.name) == ["maps/new.html", "old.md"])
        #expect(list.first?.kind == .html)
        #expect(list.first?.modified == 9)
    }

    @Test func anythingButAListIsEmpty() {
        #expect(artifactList(.null).isEmpty)
        #expect(artifactList(.object(["name": .string("a.md")])).isEmpty)
    }

    @Test func aNameGivesATitleHeadingAndFolder() {
        #expect(artifactTitle("maps/auth-flow_v2.html") == "auth flow v2")
        #expect(artifactTitle("notes.md") == "notes")
        #expect(artifactHeading("maps/reconnect-flow.svg") == "Reconnect flow")
        #expect(artifactFolder("maps/deep/auth.html") == "maps/deep/")
        #expect(artifactFolder("notes.md") == "")
    }

    @Test func eachKindHasTheBoardsLabel() {
        #expect(ArtifactKind.html.label == "Page")
        #expect(ArtifactKind.svg.label == "Map")
        #expect(ArtifactKind.markdown.label == "Notes")
        #expect(ArtifactKind.mermaid.label == "Flow")
    }

    @Test func whenItChangedReadsAsACardSaysIt() {
        #expect(changedWhen("now") == "Just now")
        #expect(changedWhen("1 day") == "Yesterday")
        #expect(changedWhen("4 min") == "4 min ago")
    }

    @Test func thePagePutsThePolicyFirstWithNoScriptsOrRequests() {
        let doc = artifactDocument("<p>hi</p>", css: ":root{--text:#000}")
        let policy = doc.range(of: "Content-Security-Policy")
        let body = doc.range(of: "<p>hi</p>")
        #expect(policy != nil && body != nil)
        #expect(policy!.lowerBound < body!.lowerBound)
        #expect(doc.contains(":root{--text:#000}"))
        #expect(artifactPolicy.hasPrefix("default-src 'none'"))
        for open in ["script-src", "connect-src", "frame-src", "form-action *"] { #expect(!artifactPolicy.contains(open)) }
        #expect(artifactPolicy.contains("form-action 'none'"))
        #expect(artifactPolicy.contains("base-uri 'none'"))
    }

    @Test func nothingLoadsButThePageItself() {
        #expect(isOwnPage("about:blank"))
        #expect(isOwnPage("about:blank#top"))
        for url in ["about:srcdoc", "about:blank?x=1", "https://example.com/", "http://127.0.0.1:9/", "file:///etc/passwd", "data:text/html,x", "javascript:alert(1)", "lantern://x"] {
            #expect(!isOwnPage(url))
        }
    }
}
