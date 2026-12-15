import Foundation
import Testing
@testable import LanternView

@Suite("Diagrams in a reply")
struct DiagramTests {
    private func kind(_ markdown: String) -> DiagramKind? {
        guard case let .code(code) = parseMarkdown(markdown).first else { return nil }
        return diagramKind(code)
    }

    @Test func aMermaidBlockIsDrawn() {
        #expect(kind("```mermaid\nflowchart LR\n  A --> B\n```") == .mermaid)
        #expect(kind("```Mermaid\nsequenceDiagram\n  A->>B: hi\n```") == .mermaid)
        #expect(kind("```mmd\ngraph TD\n  A --> B\n```") == .mermaid)
    }

    @Test func anEmptyBlockOrOtherCodeStaysCode() {
        #expect(kind("```mermaid\n\n```") == nil)
        #expect(kind("```ts\nconst a = 1\n```") == nil)
        #expect(kind("```dot\ndigraph { a -> b }\n```") == nil)
        #expect(kind("```\nflowchart LR\n  A --> B\n```") == nil)
    }

    @Test func anSVGBlockIsDrawnOnlyWhenItIsOneDrawing() {
        #expect(kind("```svg\n<svg viewBox=\"0 0 10 10\"><rect width=\"10\" height=\"10\"/></svg>\n```") == .svg)
        #expect(kind("```xml\n<?xml version=\"1.0\"?>\n<!-- a box -->\n<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>\n```") == .svg)
        #expect(kind("```xml\n<plist><dict/></plist>\n```") == nil)
        #expect(kind("```svg\n<path d=\"M0 0\"/>\n```") == nil)
        #expect(kind("```svg\n<svg><g>\n```") == nil)
    }

    @Test func aDiagramFitsTheColumnWithoutGrowing() {
        #expect(diagramFit(CGSize(width: 800, height: 400), width: 400, maxHeight: 520) == CGSize(width: 400, height: 200))
        #expect(diagramFit(CGSize(width: 200, height: 100), width: 400, maxHeight: 520) == CGSize(width: 200, height: 100))
        #expect(diagramFit(CGSize(width: 300, height: 1040), width: 400, maxHeight: 520) == CGSize(width: 150, height: 520))
        #expect(diagramFit(.zero, width: 400, maxHeight: 520) == .zero)
    }

    @Test func theFullScreenPageRunsNothingAndLoadsNothing() {
        let page = diagramViewerPage(svg: "<svg viewBox=\"0 0 400 200\"></svg>", size: CGSize(width: 400, height: 200), background: "#0f0f11")
        #expect(page.contains("Content-Security-Policy\" content=\"\(artifactPolicy)\""))
        #expect(artifactPolicy.contains("default-src 'none'"))
        #expect(!artifactPolicy.contains("script-src"))
        #expect(page.contains("maximum-scale=8"))
        #expect(page.contains("background:#0f0f11"))
        #expect(page.contains("aspect-ratio:400.000 / 200.000"))
        #expect(page.contains("<body><svg viewBox=\"0 0 400 200\"></svg></body>"))
    }
}
