import CoreGraphics
import Foundation

/// A fenced block the chat draws instead of showing its code.
public enum DiagramKind: String, Sendable {
    /// ```mermaid: drawn by the mermaid bundled in the app (the version the Mac draws with).
    case mermaid
    /// ```svg (or ```xml holding one SVG drawing): drawn as an image, so nothing in it runs or loads.
    case svg
}

/// What a fenced block draws as, if it is a diagram. Dot isn't drawn: it stays code.
public func diagramKind(_ code: CodeBlock) -> DiagramKind? {
    let lang = code.lang.lowercased()
    let text = code.text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return nil }
    switch lang {
    case "mermaid", "mmd":
        return .mermaid
    case "svg", "xml":
        return isSVGDrawing(text) ? .svg : nil
    default:
        return nil
    }
}

/// Whether some text is one SVG drawing: it opens with `<svg` (after an XML declaration or comments) and closes with `</svg>`.
func isSVGDrawing(_ text: String) -> Bool {
    var rest = Substring(text)
    while true {
        rest = rest.drop(while: \.isWhitespace)
        if rest.hasPrefix("<?") || rest.hasPrefix("<!--") || rest.hasPrefix("<!DOCTYPE") || rest.hasPrefix("<!doctype") {
            let close = rest.hasPrefix("<!--") ? "-->" : ">"
            guard let end = rest.range(of: close) else { return false }
            rest = rest[end.upperBound...]
            continue
        }
        break
    }
    return rest.hasPrefix("<svg") && rest.hasSuffix("</svg>")
}

/// The words over a diagram that couldn't be drawn (its code is shown under them).
public let diagramFailedNote = "Couldn't draw this diagram"

/// The tallest a diagram is drawn in the chat: a taller one is shown smaller, and opens full size.
public let diagramMaxHeight: Double = 520

/// The size a diagram is drawn at in a column: its own size, made smaller (never bigger) to fit the column's width and
/// `maxHeight`, keeping its shape.
public func diagramFit(_ natural: CGSize, width: CGFloat, maxHeight: CGFloat) -> CGSize {
    guard natural.width > 0, natural.height > 0 else { return .zero }
    let scale = min(1, max(width, 0) / natural.width, max(maxHeight, 0) / natural.height)
    return CGSize(width: (natural.width * scale).rounded(), height: (natural.height * scale).rounded())
}

/// The full-screen page for a drawn diagram (its SVG, as the renderer gave it back with a viewBox): scripts and loads off as
/// in an artifact, on the diagram's card colour, fitted to the screen at first (up to twice its own size), then pinched and
/// moved around by the web view's own zoom, which keeps the lines sharp.
public func diagramViewerPage(svg: String, size: CGSize, background: String) -> String {
    let w = max(size.width, 1)
    let h = max(size.height, 1)
    let ratio = w / h
    let fmt = { (v: CGFloat) in String(format: "%.3f", Double(v)) }
    let css = "html,body{margin:0;background:\(background)}body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}svg{display:block;width:min(calc(100vw - 32px),calc((100vh - 32px) * \(fmt(ratio))),\(fmt(w * 2))px);height:auto;aspect-ratio:\(fmt(w)) / \(fmt(h))}"
    return "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"\(artifactPolicy)\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=8,user-scalable=yes\"><style>\(css)</style></head><body>\(svg)</body></html>"
}
