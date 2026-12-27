import Foundation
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
        // A page whose pictures the app answers for may show those too, and nothing else changes.
        #expect(artifactPageHead(css: "", pictures: true).contains(artifactPolicy.replacingOccurrences(of: "img-src data:", with: "img-src data: lantern-picture:")))
        #expect(!artifactPageHead(css: "").contains("lantern-picture"))
    }

    @Test func nothingLoadsButThePageItself() {
        #expect(isOwnPage("about:blank"))
        #expect(isOwnPage("about:blank#top"))
        for url in ["about:srcdoc", "about:blank?x=1", "https://example.com/", "http://127.0.0.1:9/", "file:///etc/passwd", "data:text/html,x", "javascript:alert(1)", "lantern://x"] {
            #expect(!isOwnPage(url))
        }
    }

    @Test func aPageInAFileMayLoadItselfAndItsOwnPlacesOnly() {
        let page = URL(fileURLWithPath: "/tmp/artifacts/one/page.html")
        #expect(isOwnPage(page, file: page))
        #expect(isOwnPage(URL(string: page.absoluteString + "#top")!, file: page))
        for other in [
            page.absoluteString + "?x=1", "file:///tmp/artifacts/one/words", "file:///tmp/artifacts/one/", "file:///tmp/artifacts/one/page.html/more",
            "file:///tmp/artifacts/two/page.html", "file:///tmp/artifacts/one/../two/page.html", "file:///etc/passwd", "file://example.com/tmp/artifacts/one/page.html",
            "about:blank", "https://example.com/page.html", "data:text/html,x", "javascript:alert(1)",
        ] {
            #expect(!isOwnPage(URL(string: other)!, file: page), "\(other)")
        }
    }

    @Test func howFarAPageHasCome() {
        #expect(artifactProgress(2_100_000, of: 4_200_000) == "2.1 of 4.2 MB")
        #expect(artifactProgress(0, of: 30_000_000) == "0.0 of 30.0 MB")
        #expect(artifactProgress(262_144, of: 900_000) == "262 of 900 KB")
        #expect(artifactProgress(9_000_000, of: 4_200_000) == "4.2 of 4.2 MB")
        #expect(artifactProgressSpoken(2_100_000, of: 4_200_000) == "2.1 of 4.2 megabytes")
        #expect(artifactProgressSpoken(262_144, of: 900_000) == "262 of 900 kilobytes")
    }

    private func joined(_ source: String) -> String {
        textParts(source, size: 1000).map(\.text).joined()
    }

    @Test func longNotesAreCutIntoPartsThatTogetherAreTheWhole() {
        let source = (0 ..< 50).map { "## \($0)\n\n```sh\nls\n\n```\n\nsome words\n\n" }.joined()
        let parts = textParts(source, size: 1000)
        #expect(parts.count > 1)
        #expect(parts.allSatisfy { !$0.plain && $0.text.count <= 4000 })
        // Never inside a fenced block.
        #expect(parts.allSatisfy { $0.text.components(separatedBy: "```").count % 2 == 1 })
        #expect(joined(source) == source)
    }

    @Test func whatHasNoPlaceToBeCutIsShownAsPlainText() {
        let block = "```\n" + String(repeating: "a line\n", count: 5000) + "```\n"
        let one = String(repeating: "😀", count: 5000)
        for source in [block, one] {
            let parts = textParts(source, size: 1000)
            #expect(parts.allSatisfy { $0.plain && $0.text.utf8.count <= 4004 })
            #expect(parts.count > 4)
            #expect(joined(source) == source)
        }
        #expect(plainParts("a\nb", size: 1000) == [TextPart(text: "a\nb", plain: true)])
        #expect(plainParts("", size: 1000).isEmpty)
    }

    @Test func aPieceThatBeginsWithAByteOrderMarkKeepsIt() throws {
        let raw = Data("{\"text\":\"\u{FEFF}é\",\"next\":5,\"total\":5,\"version\":\"v\"}".utf8)
        let piece = try JSONDecoder().decode(RemoteArtifactPiece.self, from: JSONEncoder().encode(JSONDecoder().decode(JSONValue.self, from: raw)))
        #expect(piece.text.utf8.count == 5)
    }
}
