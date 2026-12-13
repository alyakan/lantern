import LanternProtocol

/// The small word above a card's title: an answer to a chat's question, or work.
public func webCardKind(_ card: RemoteWebCard) -> String {
    card.answer ? "Web Claude answered" : "Web Claude"
}

/// What a card is about, under its title: its canvas (or that it has none) and where it runs.
public func webCardWhere(_ card: RemoteWebCard) -> String {
    let about = card.answer ? "Answers a chat's question" : card.canvas.isEmpty ? "No design" : "About a design canvas"
    let into: String
    if card.answer, let chat = card.chat {
        into = "goes to \(chat)"
    } else if let name = card.projectName {
        into = "in \(name)"
    } else {
        into = "pick a project to run it in"
    }
    return "\(about) · \(into)"
}

/// Work with no project of its own: Run first asks which project to run it in.
public func webCardNeedsProject(_ card: RemoteWebCard) -> Bool {
    card.project == nil && !card.answer
}
