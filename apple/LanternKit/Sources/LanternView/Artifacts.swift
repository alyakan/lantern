import Foundation
import LanternProtocol

/// The kinds of artifact this app draws (a newer Mac may list more: those are left out, not guessed at).
public enum ArtifactKind: String, Sendable, Hashable, CaseIterable {
    case html, svg, markdown, mermaid

    /// As the Mac's Artifacts board names them.
    public var label: String {
        switch self {
        case .html: "Page"
        case .svg: "Map"
        case .markdown: "Notes"
        case .mermaid: "Flow"
        }
    }
}

/// One of a chat's folder's artifacts (`.lantern/artifacts/`), as the Mac listed it.
public struct Artifact: Sendable, Hashable, Identifiable {
    public var name: String
    public var kind: ArtifactKind
    public var modified: Int
    public var size: Int
    public var id: String { name }

    public init(name: String, kind: ArtifactKind, modified: Int, size: Int) {
        self.name = name
        self.kind = kind
        self.modified = modified
        self.size = size
    }
}

/// The list as the Mac sent it, checked: a row that isn't well formed, or a name that goes up or out, is dropped. Newest first.
public func artifactList(_ raw: JSONValue?) -> [Artifact] {
    var items: [Artifact] = []
    for r in raw.list {
        guard let name = r["name"].string, let kind = r["kind"].string.flatMap(ArtifactKind.init(rawValue:)) else { continue }
        let parts = name.split(separator: "/", omittingEmptySubsequences: false)
        if name.isEmpty || name.hasPrefix("/") || parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }) { continue }
        items.append(Artifact(name: name, kind: kind, modified: Int(r["modified"].number ?? 0), size: Int(r["size"].number ?? 0)))
    }
    return items.sorted { $0.modified != $1.modified ? $0.modified > $1.modified : $0.name < $1.name }
}

/// `maps/auth-flow.html` as a title: `auth flow`.
public func artifactTitle(_ name: String) -> String {
    var file = name.split(separator: "/", omittingEmptySubsequences: false).last.map(String.init) ?? name
    if let dot = file.lastIndex(of: "."), dot != file.startIndex { file = String(file[..<dot]) }
    let words = file.replacingOccurrences(of: "[-_]+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    return words.isEmpty ? name : words
}

/// A card's title: the name's words with the first a capital ("Reconnect flow").
public func artifactHeading(_ name: String) -> String {
    let t = artifactTitle(name)
    return t.prefix(1).uppercased() + t.dropFirst()
}

/// The folders above it, as `maps/`: none for one at the top.
public func artifactFolder(_ name: String) -> String {
    guard let slash = name.lastIndex(of: "/") else { return "" }
    return String(name[...slash])
}

/// When it changed, as a card says it, from home's `ago`: "4 min ago", "Yesterday", "Just now".
public func changedWhen(_ ago: String) -> String {
    switch ago {
    case "now": "Just now"
    case "1 day": "Yesterday"
    default: "\(ago) ago"
    }
}

/// Said above a page drawn here.
public let artifactWebNote = "Shown without scripts, and nothing from the web is loaded."
/// Said above a diagram's source.
public let artifactMermaidNote = "A diagram is drawn on your Mac. Its source is here."
/// Said when the folder has none.
public let artifactsEmpty = "Nothing here yet. Ask Claude to put a page, a diagram or notes in this folder's .lantern/artifacts/, and it shows up here."

/// What a page may do in the web view: show what it carries and style itself, nothing else (no scripts, no requests, no forms).
public let artifactPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'"

/// What a page for the web view has before the artifact: the policy first, then the phone's colours (`css`, from LanternDesign's
/// pageVariables) and plain defaults. A big artifact is written straight after it in a file, never held whole.
///
/// Nothing wider than the screen, its shape kept; but an image that says only its height keeps it, as on the Mac.
///
/// `pictures`: the app answers the page's `lantern-picture:` links (the pictures lying beside it), so it may show those too.
public func artifactPageHead(css: String, pictures: Bool = false) -> String {
    let policy = pictures ? artifactPolicy.replacingOccurrences(of: "img-src data:", with: "img-src data: lantern-picture:") : artifactPolicy
    let base = "html{color-scheme:var(--color-scheme)}body{margin:0;padding:16px;background:var(--pane);color:var(--text);font:16px/1.5 var(--ui);overflow-wrap:anywhere}img,svg,canvas,video{max-width:100%}svg,canvas,video,img:where(:not([height]:not([width]))){height:auto}img:where([height]:not([width])){object-fit:contain}a{color:var(--accent-ink)}pre,code{font-family:var(--mono)}table{border-collapse:collapse}th,td{border:1px solid var(--line);padding:4px 8px}"
    return "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>\(css)\(base)</style></head><body>"
}

/// The page for the web view, with the artifact as the Mac sent it.
public func artifactDocument(_ body: String, css: String) -> String {
    artifactPageHead(css: css) + body + "</body></html>"
}

/// Whether a load the web view asks for is the page itself, or a place in it (nothing else may load or open from it).
public func isOwnPage(_ url: String) -> Bool {
    url == "about:blank" || url.hasPrefix("about:blank#")
}

/// Whether a load asks for the page itself, in the file at `page`, or a place in it: no other file, however it is spelt.
public func isOwnPage(_ url: URL, file page: URL) -> Bool {
    guard url.isFileURL, url.query == nil, (url.host() ?? "").isEmpty else { return false }
    return url.standardizedFileURL.resolvingSymlinksInPath().path == page.standardizedFileURL.resolvingSymlinksInPath().path
}

private func progress(_ received: Int, _ total: Int, kilo: String, mega: String) -> String {
    let total = max(total, 0), got = min(max(received, 0), total)
    return total >= 1_000_000 ? String(format: "%.1f of %.1f %@", Double(got) / 1e6, Double(total) / 1e6, mega) : "\(got / 1000) of \(total / 1000) \(kilo)"
}

/// How far an artifact on its way has come: "2.1 of 4.2 MB".
public func artifactProgress(_ received: Int, of total: Int) -> String {
    progress(received, total, kilo: "KB", mega: "MB")
}

/// The same, as it is read out.
public func artifactProgressSpoken(_ received: Int, of total: Int) -> String {
    progress(received, total, kilo: "kilobytes", mega: "megabytes")
}

/// Past this many bytes, notes and a diagram's source are drawn a part at a time.
public let bigArtifactText = 200_000

/// A part of a long artifact's words: Markdown to draw, or text to show as it is.
public struct TextPart: Hashable, Sendable {
    public var text: String
    public var plain: Bool

    public init(text: String, plain: Bool) {
        self.text = text
        self.plain = plain
    }
}

/// Long notes in parts of about `size` characters that together are the whole of them: cut where the Markdown reads the same
/// cut as whole (settledCuts), and, where there is no such place for a long way (one huge block of code, a file with link
/// definitions), into plain text at the ends of lines.
public func textParts(_ source: String, size: Int = 20000) -> [TextPart] {
    let text = source.replacingOccurrences(of: "\r\n", with: "\n")
    var parts: [TextPart] = []
    var start = (index: text.startIndex, at: 0)
    var last = start
    func add(to end: (index: String.Index, at: Int)) {
        let slice = text[start.index ..< end.index]
        if end.at - start.at <= size * 4 { parts.append(TextPart(text: String(slice), plain: false)) } else { parts += plainParts(String(slice), size: min(size, 8000)) }
        start = end
    }
    func reach(_ cut: (index: String.Index, at: Int)) {
        if cut.at - start.at > size, last.at > start.at { add(to: last) }
        if cut.at - start.at > size { add(to: cut) }
        last = cut
    }
    // Each place is found from the one before: counting from the start each time takes minutes on megabytes.
    var place = start
    for cut in settledCuts(text) {
        place = (text.index(place.index, offsetBy: cut - place.at, limitedBy: text.endIndex) ?? text.endIndex, cut)
        reach(place)
    }
    reach((text.endIndex, place.at + text.distance(from: place.index, to: text.endIndex)))
    if start.index < text.endIndex { add(to: last) }
    return parts
}

/// Words to show as they are, in parts of about `size` bytes: cut at the ends of lines, or between characters in a line longer
/// than that.
public func plainParts(_ source: String, size: Int = 8000) -> [TextPart] {
    var parts: [TextPart] = []
    let bytes = source.utf8
    var start = bytes.startIndex
    while start < bytes.endIndex {
        var end = bytes.index(start, offsetBy: size, limitedBy: bytes.endIndex) ?? bytes.endIndex
        if end < bytes.endIndex {
            if let line = bytes[start ..< end].lastIndex(of: 10) {
                end = bytes.index(after: line)
            } else {
                while end < bytes.endIndex, bytes[end] & 0xC0 == 0x80 { end = bytes.index(after: end) }
            }
        }
        parts.append(TextPart(text: String(decoding: bytes[start ..< end], as: UTF8.self), plain: true))
        start = end
    }
    return parts
}
