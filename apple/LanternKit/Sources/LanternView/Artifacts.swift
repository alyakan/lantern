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
public let artifactWebNote = "Shown without scripts, and nothing it links to is loaded."
/// Said above a diagram's source.
public let artifactMermaidNote = "A diagram is drawn on your Mac. Its source is here."
/// Said when the folder has none.
public let artifactsEmpty = "Nothing here yet. Ask Claude to put a page, a diagram or notes in this folder's .lantern/artifacts/, and it shows up here."

/// What a page may do in the web view: show what it carries and style itself, nothing else (no scripts, no requests, no forms).
public let artifactPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'"

/// The page for the web view: the policy first, then the phone's colours (`css`, from LanternDesign's pageVariables) and plain
/// defaults, then the artifact as the Mac sent it.
public func artifactDocument(_ body: String, css: String) -> String {
    let base = "html{color-scheme:var(--color-scheme)}body{margin:0;padding:16px;background:var(--pane);color:var(--text);font:16px/1.5 var(--ui);overflow-wrap:anywhere}img,svg,canvas,video{max-width:100%;height:auto}a{color:var(--accent-ink)}pre,code{font-family:var(--mono)}table{border-collapse:collapse}th,td{border:1px solid var(--line);padding:4px 8px}"
    return "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"\(artifactPolicy)\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>\(css)\(base)</style></head><body>\(body)</body></html>"
}

/// Whether a load the web view asks for is the page itself, or a place in it (nothing else may load or open from it).
public func isOwnPage(_ url: String) -> Bool {
    url == "about:blank" || url.hasPrefix("about:blank#")
}
