import Foundation
import LanternProtocol

/// What a prompt (a permission, an approval, a question) says on the phone: its tag, its title and the one line of detail to
/// read before deciding. Inputs come from Claude and may be anything, so every read is checked.
public enum PromptKind: Sendable, Equatable {
    case allow, question
}

public struct QuestionOption: Equatable, Hashable, Sendable {
    public var label: String
    public var description: String
    public init(label: String, description: String) {
        self.label = label
        self.description = description
    }
}

public struct Question: Equatable, Hashable, Sendable {
    public var question: String
    public var header: String
    public var options: [QuestionOption]
    public var multiSelect: Bool
    public init(question: String, header: String, options: [QuestionOption], multiSelect: Bool) {
        self.question = question
        self.header = header
        self.options = options
        self.multiSelect = multiSelect
    }
}

public struct PromptView: Equatable, Sendable {
    public var kind: PromptKind
    /// "Run a command": what sort of thing this is.
    public var tag: String
    public var title: String
    /// The command, path or address to read before allowing (nil: none).
    public var detail: String?
    public var questions: [Question] = []
}

public struct Approval: Equatable, Sendable {
    public var action: String
    public var why: String
    public init(action: String, why: String) {
        self.action = action
        self.why = why
    }
}

public func questionsOf(_ input: JSONValue?) -> [Question] {
    input["questions"].list.compactMap { q in
        guard let question = q["question"].text else { return nil }
        let options = q["options"].list.compactMap { o in o["label"].text.map { QuestionOption(label: $0, description: o["description"].text ?? "") } }
        return Question(question: question, header: q["header"].text ?? "", options: options, multiSelect: q["multiSelect"].isTrue)
    }
}

/// The last part of a path: "/Users/you/dev/lantern/package.json" is "package.json".
func nameOf(_ path: String) -> String {
    path.split(separator: "/").last.map(String.init) ?? path
}

public func promptView(_ toolName: String, _ input: JSONValue?) -> PromptView {
    if toolName == "AskUserQuestion" {
        let questions = questionsOf(input)
        return PromptView(kind: .question, tag: "A question", title: questions.first?.question ?? "Claude has a question", detail: nil, questions: questions)
    }
    let allow = { (tag: String, title: String, detail: String?) in PromptView(kind: .allow, tag: tag, title: title, detail: detail) }
    if let approval = approvalOf(toolName, input) {
        return allow("Approval", "Approve \(approval.action)?", approval.why.isEmpty ? nil : approval.why)
    }
    // The cards of show_variations and show_knobs are answered with their own choices (Shape.swift): named here so a list says what they are.
    if toolName == variationsTool { return allow("Versions", "Pick a version: \(input["title"].text ?? "a screen")", nil) }
    if toolName == knobsTool { return allow("Animation", "Tune \(input["title"].text ?? "the app")", nil) }
    let file = input["file_path"].text
    switch toolName {
    case "ExitPlanMode": return allow("A plan", "Approve Claude's plan?", input["plan"].text)
    case "Bash": return allow("Run a command", input["description"].text ?? "Run this command?", input["command"].text)
    case "Write": return allow("Write a file", "Write \(nameOf(file ?? "a file"))?", file)
    case "Edit", "MultiEdit", "NotebookEdit":
        let path = file ?? input["notebook_path"].text
        return allow("Change a file", "Change \(nameOf(path ?? "a file"))?", path)
    case "Read": return allow("Read a file", "Read \(nameOf(file ?? "a file"))?", file)
    case "WebFetch": return allow("Open a web page", "Open this page?", input["url"].text)
    case "WebSearch": return allow("Search the web", "Search the web?", input["query"].text)
    default:
        // An MCP tool is "mcp__server__tool"; say the tool, and what it was given in a line.
        let tool = toolName.hasPrefix("mcp__") ? toolName.components(separatedBy: "__").dropFirst().joined(separator: " ") : toolName
        let first = input.fields.first { $0.1.string != nil }?.1
        return allow("Use a tool", "Use \(tool)?", first.text)
    }
}

/// What a tool was given, field by field, for a tool with no words of its own to show (an MCP tool): its name made readable,
/// and its value as text (anything that isn't text, as JSON). Empty ones are left out; nothing else is, so what is allowed is
/// all seen. A JSON object keeps no order here, so the fields are by name.
public func fieldsOf(_ input: JSONValue?) -> [(label: String, value: String)] {
    input.fields.compactMap { key, value in
        let text: String
        switch value {
        case let .string(s): text = s.trimmingCharacters(in: .whitespacesAndNewlines)
        case .null: text = ""
        case let .number(n): text = n.rounded() == n && abs(n) < 1e15 ? String(Int(n)) : String(n)
        case let .bool(b): text = b ? "true" : "false"
        case .array, .object:
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            text = (try? encoder.encode(value)).map { String(decoding: $0, as: UTF8.self) } ?? ""
        }
        return text.isEmpty ? nil : (key.replacingOccurrences(of: "_", with: " "), text)
    }
}

/// Claude's approval card (request_approval on Lantern's MCP server): the Mac names it "Approval".
public let approvalTool = "Approval"
private let approvalToolNames = [approvalTool, "mcp__lantern__request_approval"]

/// What an approval asks to approve, and what Claude says about it ("" when nothing); nil when it isn't an approval.
public func approvalOf(_ toolName: String, _ input: JSONValue?) -> Approval? {
    guard approvalToolNames.contains(toolName) else { return nil }
    return Approval(action: input["action"].text ?? "an action", why: input["details"].text ?? input["reason"].text ?? "")
}
