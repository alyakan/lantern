import Foundation
import LanternProtocol
import LanternSync
import LanternSync

// What Copy on a question or approval card gives: its words as plain text, in the order they are read, everything in full.
// The Mac gives the same for the same request (cardText.ts); src/lib/cardText.examples.json is read by both sides' tests.
// Words and commands are copied exactly as they were sent: nothing added to them (no "$ "), nothing unmarked, no line
// break lost. It only reads: copying answers nothing.

/// The fields Claude Code's own Bash request has; one carrying others shows no line of its own (the Mac's BASH_KEYS).
private let bashKeys: Set<String> = ["command", "description", "timeout", "run_in_background"]

private func lines(_ parts: [String]) -> String {
    parts.filter { !$0.isEmpty }.joined(separator: "\n")
}

private func item(_ label: String, _ about: String) -> String {
    about.isEmpty ? "- \(label)" : "- \(label): \(about)"
}

/// A value as its field's line shows it: words as they are, anything else (nothing at all included) as compact JSON with
/// its keys in order.
private func written(_ value: JSONValue) -> String {
    if case let .string(s) = value, !s.isEmpty { return s }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return (try? encoder.encode(value)).map { String(decoding: $0, as: UTF8.self) } ?? ""
}

/// A field on a line of its own, "name: value"; a value of several lines starts on the next one.
private func field(_ name: String, _ value: JSONValue) -> String {
    let text = written(value)
    return text.unicodeScalars.contains("\n") ? "\(name):\n\(text)" : "\(name): \(text)"
}

/// Every field not already placed: a change's old then new, then the rest by name. A MultiEdit's edits are read out in turn.
private func rest(_ tool: String, _ input: JSONValue?, _ placed: Set<String>) -> [String] {
    let change = ["old_string", "new_string"]
    let left = input.fields.filter { !placed.contains($0.0) }
    let ordered = change.compactMap { key in left.first { $0.0 == key } } + left.filter { !change.contains($0.0) }
    return ordered.flatMap { key, value -> [String] in
        if tool == "MultiEdit", key == "edits", case let .array(edits) = value, edits.allSatisfy({ if case .object = $0 { true } else { false } }) {
            return edits.enumerated().map { n, edit in lines(["edit \(n + 1) of \(edits.count):"] + rest("", edit, [])) }
        }
        return [field(key, value)]
    }
}

/// A tool's request: what Claude wants, then the command, path or address in full, then everything else it was given.
private func toolText(_ tool: String, _ input: JSONValue?) -> String {
    let head = "Claude wants to \(tool == "Bash" ? "run" : "use \(tool)")"
    let main = ["command", "file_path", "notebook_path", "url", "query"].first { input[$0].string?.isEmpty == false }
    // A command's own line shows only on a request shaped as Bash's own. On any other the card hides it, and the copy says so.
    let about = tool == "Bash" ? input["description"].string ?? "" : ""
    let shaped = tool == "Bash" && input.fields.allSatisfy { bashKeys.contains($0.0) }
    let hidden = !about.isEmpty && !shaped && main != nil
    let bare = shaped ? about : ""
    let placed = Set([main, !bare.isEmpty || hidden ? "description" : nil].compactMap { $0 })
    return lines(
        [head, main.flatMap { input[$0].string } ?? "", bare] + rest(tool, input, placed)
            + [hidden ? "(description left out: the card doesn't show it on a request with other fields)" : ""])
}

/// The agents other than Claude Code that Lantern writes a request out for.
private let otherAgents: Set<String> = ["codex", "gemini", "antigravity"]

/// Which of them asks: the request names it, and the chat runs on it. Neither alone will do. A tool of Claude's may take a
/// field called `provider`, and a chat's provider may be an endpoint of the user's, which is Claude Code underneath.
/// `chatProvider` is the chat's name for what it runs on (RemoteChat.provider), nil for Claude.
private func askingAgent(_ input: JSONValue?, _ chatProvider: () -> String?) -> String? {
    guard let id = input["provider"].string, otherAgents.contains(id), chatProvider() == providerName(id) else { return nil }
    return id
}

/// Another agent's request, as the Mac's card lays it out, then anything else it carries.
private func agentText(_ tool: String, _ input: JSONValue?, _ agent: String) -> String {
    // `provider` and `rule_calls` are Lantern's own bookkeeping, not part of the request.
    var placed: Set<String> = ["provider", "rule_calls"]
    func text(_ key: String) -> String {
        guard let s = input[key].string, !s.isEmpty else { return "" }
        placed.insert(key)
        return s
    }
    let action = text("action")
    var main = text("command")
    if main.isEmpty { main = text("file_path") }
    if main.isEmpty { main = text("permissions") }
    let cwd = text("cwd")
    let network = text("network")
    let description = text("description")
    let warnings = input["warnings"].list.compactMap(\.string)
    if !warnings.isEmpty, warnings.count == input["warnings"].list.count { placed.insert("warnings") }
    return lines(
        ["Allow \(tool)?", action, main] + rest(tool, input, placed) + [
            cwd.isEmpty ? "" : "Runs in: \(cwd)",
            network.isEmpty ? "" : "Network: \(network)",
            description.isEmpty ? "" : "\(providerName(agent)) says, and Lantern doesn't check: \(description)",
        ] + warnings.map { "⚠ \($0)" })
}

/// `chatProvider` is looked up only for a request that names another agent, so a card of Claude's reads nothing for it.
public func cardText(_ tool: String, _ input: JSONValue?, chatProvider: @autoclosure () -> String?) -> String {
    if tool == "AskUserQuestion" {
        return questionsOf(input).map(questionText).joined(separator: "\n\n")
    }
    if let agent = askingAgent(input, chatProvider) { return agentText(tool, input, agent) }
    if approvalOf(tool, input) != nil {
        let action = input["action"].text ?? "(no action named)"
        return lines([action, input["details"].nonEmpty ?? input["reason"].string ?? ""])
    }
    switch tool {
    case "ExitPlanMode": return lines(["Claude's plan", input["plan"].string ?? ""])
    case "Reproduce": return lines(["Reproduce the bug", input["steps"].string ?? ""])
    case variationsTool:
        guard let view = variationsOf(input) else { return "Pick a version" }
        return lines(["Pick a version", view.title] + view.versions.map { item($0.label, $0.note) })
    case knobsTool:
        guard let view = knobsOf(input) else { return "Tune the app" }
        return lines(["Tune \(view.app)", view.instructions] + view.animations.map { item($0.name, $0.watch) })
    default: return toolText(tool, input)
    }
}

/// What the chat that asked `requestId` runs on when that isn't Claude: its RemoteChat.provider.
public func providerAsking(_ state: SyncState, _ requestId: String) -> String? {
    let slot = state.waiting.first { $0.requestId == requestId }?.slot
        ?? state.views.first { $0.value.items.contains { ($0.kind == .prompt || $0.kind == .desktop) && $0.id == requestId } }?.key
    return state.chats.first { $0.slot == slot }?.provider
}

/// One question and its options.
public func questionText(_ q: Question) -> String {
    lines([q.question] + q.options.map { item($0.label, $0.description) })
}

/// A thread's card over the box: who asks, and its words.
public extension ThreadAsk {
    var copyText: String { lines([kicker, text]) }
}
