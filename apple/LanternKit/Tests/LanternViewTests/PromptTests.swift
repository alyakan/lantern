import Foundation
import LanternProtocol
import LanternView
import Testing

private func j(_ text: String) -> JSONValue {
    try! JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
}

@Suite("What a prompt says")
struct PromptTests {
    @Test func namesACommandWithTheLineToReadBeforeAllowingIt() {
        let v = promptView("Bash", j(#"{"command":"git push origin release/0.1.53","description":"Push the release branch"}"#))
        #expect(v.kind == .allow && v.tag == "Run a command" && v.title == "Push the release branch" && v.detail == "git push origin release/0.1.53")
        #expect(promptView("Bash", j(#"{"command":"ls"}"#)).title == "Run this command?")
    }

    @Test func namesFilesByTheirLastPartAndThePathInFullAsTheDetail() {
        let v = promptView("Edit", j(#"{"file_path":"/Users/you/dev/lantern/package.json"}"#))
        #expect(v.tag == "Change a file" && v.title == "Change package.json?" && v.detail == "/Users/you/dev/lantern/package.json")
        #expect(promptView("Write", j(#"{"file_path":"/p/new.ts"}"#)).tag == "Write a file")
        let web = promptView("WebFetch", j(#"{"url":"https://example.com"}"#))
        #expect(web.tag == "Open a web page" && web.detail == "https://example.com")
    }

    @Test func readsAQuestionsOptionsAndSurvivesAnInputThatIsntOne() {
        let input = j(#"{"questions":[{"question":"Which channel?","header":"Channel","options":[{"label":"Stable","description":"Everyone"},{"label":"Beta"},{"nope":1}],"multiSelect":false},{"header":"no question"}]}"#)
        let v = promptView("AskUserQuestion", input)
        #expect(v.kind == .question && v.tag == "A question" && v.title == "Which channel?")
        #expect(v.questions == [Question(question: "Which channel?", header: "Channel", options: [.init(label: "Stable", description: "Everyone"), .init(label: "Beta", description: "")], multiSelect: false)])
        #expect(questionsOf(.string("garbage")).isEmpty)
        #expect(promptView("AskUserQuestion", nil).title == "Claude has a question")
    }

    @Test func saysAnMCPToolByItsNameAndAnApprovalByWhatItApproves() {
        let v = promptView("mcp__lantern__storage_scan", j(#"{"path":"/tmp"}"#))
        #expect(v.tag == "Use a tool" && v.title == "Use lantern storage_scan?" && v.detail == "/tmp")
        #expect(approvalOf("mcp__lantern__request_approval", j(#"{"action":"merge PR 12","reason":"CI is green"}"#)) == Approval(action: "merge PR 12", why: "CI is green"))
        #expect(approvalOf("Bash", j("{}")) == nil)
    }

    @Test func readsAnApprovalAsTheMacSendsIt() {
        #expect(approvalOf("Approval", j(#"{"action":"Merge PR #144","details":"CI is green.\nSquash merge."}"#)) == Approval(action: "Merge PR #144", why: "CI is green.\nSquash merge."))
        let v = promptView("Approval", j(#"{"action":"Merge PR #144","details":"CI is green."}"#))
        #expect(v.kind == .allow && v.tag == "Approval" && v.title == "Approve Merge PR #144?" && v.detail == "CI is green.")
        #expect(promptView("Approval", j(#"{"action":"Push tag v1"}"#)).detail == nil)
        // A JSON object keeps no order here: the fields are by name.
        #expect(fieldsOf(j(#"{"file_path":"/tmp/a","count":3,"deep":{"a":1},"empty":"  ","gone":null}"#)).map { [$0.label, $0.value] } == [
            ["count", "3"],
            ["deep", "{\n  \"a\" : 1\n}"],
            ["file path", "/tmp/a"],
        ])
        #expect(fieldsOf(.string("garbage")).isEmpty)
        let plan = promptView("ExitPlanMode", j(#"{"plan":"1. Do it"}"#))
        #expect(plan.tag == "A plan" && plan.title == "Approve Claude's plan?" && plan.detail == "1. Do it")
    }
}
