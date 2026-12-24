import Foundation
import LanternProtocol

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

/// A value as its field's line shows it: words as they are, anything else as compact JSON with its keys in order.
private func written(_ value: JSONValue) -> String {
    switch value {
    case let .string(s): return s
    case .null: return ""
    default:
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(value)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }
}

/// A tool's request: what Claude wants, then the command, path or address in full, or every field it was given.
private func toolText(_ tool: String, _ input: JSONValue?) -> String {
    let head = "Claude wants to \(tool == "Bash" ? "run" : "use \(tool)")"
    let fields = input.fields
    let main = ["command", "file_path", "notebook_path", "url", "query"].lazy.compactMap { input[$0].string }.first
    if let main {
        let shaped = tool == "Bash" && fields.allSatisfy { bashKeys.contains($0.0) }
        return lines([head, main, shaped ? input["description"].string ?? "" : ""])
    }
    return lines([head] + fields.map { ($0.0, written($0.1)) }.filter { !$0.1.isEmpty }.map { "\($0.0): \($0.1)" })
}

public func cardText(_ tool: String, _ input: JSONValue?) -> String {
    if tool == "AskUserQuestion" {
        return questionsOf(input).map(questionText).joined(separator: "\n\n")
    }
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

/// One question and its options.
public func questionText(_ q: Question) -> String {
    lines([q.question] + q.options.map { item($0.label, $0.description) })
}

/// A thread's card over the box: who asks, and its words.
public extension ThreadAsk {
    var copyText: String { lines([kicker, text]) }
}
