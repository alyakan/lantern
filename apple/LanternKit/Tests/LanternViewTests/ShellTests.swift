import LanternSync
import LanternView
import Testing

/// Characters built from their code points, so the test says what it tries (they can't be seen in a source file).
private func chars(_ codes: UInt32...) -> [String] { codes.map { String(Character(Unicode.Scalar($0)!)) } }

@Suite("The terminal on the phone")
struct ShellTests {
    @Test func aBangStartsItAndIsNotPartOfTheCommand() {
        #expect(isTerminal("!git status"))
        #expect(isTerminal("!"))
        #expect(!isTerminal(" !git"))
        #expect(!isTerminal("hello !"))
        #expect(commandOf("!git status") == "git status")
        #expect(commandOf("!") == "")
        #expect(commandOf("plain") == "plain")
    }

    @Test func theFieldShowsATerminalWithoutItsBang() {
        #expect(boxText("!", over: "", canRun: true) == "!")
        #expect(boxText("git", over: "!", canRun: true) == "!git")
        #expect(boxText("", over: "!g", canRun: true) == "!", "emptied, it is still a terminal")
        #expect(boxText("!curl x", over: "!", canRun: true) == "!curl x", "a pasted command's own")
        #expect(boxText("hello", over: "hell", canRun: true) == "hello")
        #expect(boxText("!!", over: "!", canRun: false) == "!!", "only text on a Mac that runs none")
        #expect(withoutBang("!git status") == "git status")
        #expect(withoutBang("!!x!") == "x!")
    }

    /// A Mac that can't run commands closes the link on `op: shell`: there "!" is just text, sent as a message.
    @Test func onAMacThatCantRunCommandsTheBoxIsNeverATerminal() {
        #expect(isTerminal("!ls", canRun: true))
        #expect(!isTerminal("!ls", canRun: false))
        #expect(!isTerminal("ls", canRun: true))
    }

    @Test func cleanOutputDropsColourAndKeepsARedrawnLinesLastDraw() {
        #expect(cleanOutput("\u{1b}[32mok\u{1b}[0m\r\n 10%\r 50%\r100%\ndone\n") == "ok\n100%\ndone\n")
        #expect(cleanOutput("\u{1b}]0;title\u{07}a\tb\u{07}\u{08}c\n") == "a\tbc\n")
        #expect(cleanOutput("\u{1b}]8;;https://x.test\u{1b}\\link\u{1b}]8;;\u{1b}\\") == "link")
    }

    @Test func lastLinesKeepsTheEndAndCountsWhatIsLeftOut() {
        #expect(lastLines("a\nb\nc\n", 2) == ("b\nc", 1))
        #expect(lastLines("a\nb\n", 5) == ("a\nb", 0))
    }

    @Test func keepEndKeepsTheEndOfALongOutput() {
        #expect(keepEnd("short") == "short")
        let long = String(repeating: "x", count: shellKeepChars) + "tail"
        #expect(keepEnd(long).count == shellKeepChars)
        #expect(keepEnd(long).hasSuffix("tail"))
    }

    @Test func howACommandEnded() {
        #expect(endLine(.failed, 1) == "exit 1")
        #expect(endLine(.done, 0) == "exit 0")
        #expect(endLine(.stopped, nil) == "stopped")
        #expect(endLine(.running, nil) == "")
        #expect(endLine(.failed, nil) == "")
    }

    @Test func plainTypedUndoesSmartPunctuation() {
        #expect(plainTyped("git log —oneline –x") == "git log --oneline -x")
        #expect(plainTyped("echo “hi” ‘there’") == "echo \"hi\" 'there'")
        #expect(plainTyped("wait…") == "wait...")
        #expect(plainTyped("plain -- text") == "plain -- text")
    }

    @Test func aCommandOnOneLineStaysAsItIs() {
        #expect(commandTyped("git status ") == "git status ")
        #expect(commandTyped("") == "")
    }

    @Test func thePastedLineBreakAtTheEndGoes() {
        #expect(commandTyped("git status\n") == "git status")
        #expect(commandTyped("git status\r\n") == "git status")
        #expect(commandTyped("git status\r") == "git status")
        #expect(!hasHiddenChars(commandTyped("npm test\r\n")))
    }

    @Test func pastedLinesRunOneAfterTheOther() {
        #expect(commandTyped("cd foo\nls") == "cd foo; ls")
        #expect(commandTyped("cd foo\r\n\r\n  ls -la\n") == "cd foo; ls -la")
    }

    @Test func aContinuedLineGoesOnWithASpace() {
        #expect(commandTyped("docker run \\\n  -it ubuntu") == "docker run -it ubuntu")
        #expect(commandTyped("npm ci &&\nnpm test") == "npm ci && npm test")
        #expect(commandTyped("cat a |\ngrep b") == "cat a | grep b")
        #expect(commandTyped("sleep 5 &\necho hi") == "sleep 5 & echo hi")
    }

    @Test func oddSpacesBecomeSpaces() {
        let s = chars(0xa0, 0x202f, 0x2007)
        #expect(commandTyped("ls\(s[0])-la\(s[1])~\(s[2])x") == "ls -la ~ x")
        #expect(commandTyped("git log —oneline\n") == "git log --oneline")
    }

    @Test func aCharacterThatCantBeSeenIsLeftInToBeRefused() {
        let c = chars(0x200b, 0x202e, 0xfeff, 0x2028)
        #expect(hasHiddenChars(commandTyped("rm\(c[0]) x\n")))
        #expect(hasHiddenChars(commandTyped("echo \(c[1])abc")))
        #expect(hasHiddenChars(commandTyped("\(c[2])ls\npwd")))
        #expect(hasHiddenChars(commandTyped("ls\(c[3])\npwd")))
        #expect(hasHiddenChars(commandTyped("ls \(c[2])\\\n-la")))
    }

    @Test func itsOwnResultComesBackTheSame() {
        for t in ["cd foo\nls", "a \\\nb", "x y\r\n"] {
            #expect(commandTyped(commandTyped(t)) == commandTyped(t))
        }
    }

    @Test func hiddenCharsAreFoundAndOrdinaryTextPasses() {
        let bad = chars(0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0xfeff, 0xad, 0x61c, 0x2028, 0x2029,
                      0x00, 0x01, 0x08, 0x0a, 0x0d, 0x1b, 0x7f, 0x85, 0x9f)
        for c in bad {
            #expect(hasHiddenChars("ls \(c) -la"), "U+\(String(c.unicodeScalars.first!.value, radix: 16))")
        }
        for fine in ["git status", "printf 'a\tb'", "echo café", "echo 日本語 😀", "ls -la ~/Documents", "echo \"quoted\""] {
            #expect(!hasHiddenChars(fine))
        }
    }

    @Test func tellClaudeSaysWhatRanHowItEndedAndWhatItPrinted() {
        #expect(tellClaude("npm test", "1 failed\n\u{1b}[31mFAIL\u{1b}[0m a.test.ts\n", .failed, 1)
            == "I ran this in the terminal on my Mac (exit 1):\n\n```\n$ npm test\n1 failed\nFAIL a.test.ts\n```")
    }

    @Test func tellClaudeKeepsTheEndOfALongOutput() {
        let out = (0 ..< shellTellLines + 10).map { "line \($0)" }.joined(separator: "\n")
        let text = tellClaude("make", out, .done, 0)
        #expect(text.contains("(the start of the output is left out)"))
        #expect(text.contains("line \(shellTellLines + 9)"))
        #expect(!text.contains("line 0\n"))
    }

    @Test func tellClaudesFenceCantBeClosedByTheOutput() {
        let text = tellClaude("echo", "```\nsneaky\n```", .done, 0)
        #expect(text.split(separator: "\n", omittingEmptySubsequences: false)[2] == "````")
        #expect(text.hasSuffix("````"))
    }
}
