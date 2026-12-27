import Foundation

// Dictation into the message box (mobile/src/view/dictation.ts): what is heard is written in after what is already there, a
// finished stretch is kept and the next adds to it, and a leading "!" is never written (it would make the box a terminal).

/// Where dictation stands.
public struct Dictated: Equatable, Sendable {
    /// What was in the box before.
    var before: String
    /// Every stretch that is finished: the recognizer said so, or began again after a pause.
    var done = ""
    /// The stretch it is still working on (it changes as more is heard).
    var heard = ""
    /// The recognizer said this stretch has ended: what comes next is a new one.
    var ended = false
    /// What the box says as a result.
    public var shown: String { join(join(before, done), heard) }
}

/// How long it listens to nothing before it stops by itself.
public let dictationSilenceMs = 8000

/// Two pieces of text with one space between them (none when either is empty or the first ends in whitespace).
private func join(_ a: String, _ b: String) -> String {
    if a.isEmpty { return b }
    if b.isEmpty { return a }
    return a.last?.isWhitespace == true ? a + b : "\(a) \(b)"
}

/// Nothing heard yet, over what the box already holds.
public func beginDictation(_ box: String) -> Dictated { Dictated(before: box) }

/// What a result from the recognizer does to the box. `ended`: the recognizer says this stretch is over, though it listens on.
///
/// After a pause the recognizer begins its text again with only the new words, without a final result for the old ones, so a
/// text that starts over is added after what was heard and never put in its place.
public func dictate(_ state: Dictated, _ transcript: String, isFinal: Bool, ended: Bool = false) -> Dictated {
    var words = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
    while words.hasPrefix("!") { words.removeFirst() }
    words = words.trimmingCharacters(in: .whitespaces)
    var next = state
    if !words.isEmpty {
        let new = letters(words), done = letters(state.done)
        if done.count >= 4, new.starts(with: done) {
            // It is back to the whole text, the finished stretches included.
            next.done = ""
        } else if startsOver(letters(state.heard), new, ended: state.ended) {
            next.done = join(state.done, state.heard)
        }
        next.heard = words
        next.ended = ended || state.ended && letters(state.heard) == new
    }
    if isFinal {
        next.done = join(next.done, next.heard)
        next.heard = ""
        next.ended = false
    }
    return next
}

/// Only what is said, to compare two guesses by: they differ in capitals and punctuation all the time.
private func letters(_ text: String) -> [Character] { text.lowercased().filter { $0.isLetter || $0.isNumber } }

/// Whether `new` is a new stretch and not a better guess at `old`. After an ended stretch it is, unless it goes on from the
/// same words. Without that word from the recognizer, a guess that suddenly lost half its length is: a better guess hardly
/// ever does, unless little was said yet and it begins the same.
private func startsOver(_ old: [Character], _ new: [Character], ended: Bool) -> Bool {
    if old.isEmpty { return false }
    let same = zip(old, new).prefix { $0 == $1 }.count
    if ended { return same * 2 <= old.count }
    guard new.count * 2 <= old.count else { return false }
    return old.count >= 12 || old.count >= 6 && same * 2 <= new.count
}

/// The language to listen in, out of the ones the recognizer has.
public enum DictationLanguage: Equatable, Sendable {
    case some(String)
    /// The phone doesn't say: the recognizer chooses for itself.
    case phoneDecides
    /// The language isn't there at all.
    case unsupported
}

/// The phone's own language when the recognizer has it, else one in the same language ("en-EG" has none of its own: "en-US"),
/// else unsupported. With none listed, the phone's own is tried as it is.
public func pickLanguage(_ phone: String?, _ available: [String]) -> DictationLanguage {
    let dashed = { (l: String) in l.replacingOccurrences(of: "_", with: "-") }
    if available.isEmpty { return phone.map { .some(dashed($0)) } ?? .phoneDecides }
    guard let phone else { return .phoneDecides }
    let want = dashed(phone)
    if let exact = available.first(where: { dashed($0) == want }) { return .some(exact) }
    let language = want.split(separator: "-").first.map { $0.lowercased() } ?? want.lowercased()
    let same = available.filter { dashed($0).split(separator: "-").first?.lowercased() == language }
    if let pick = same.first(where: { dashed($0).lowercased() == "\(language)-\(language)" }) ?? same.first(where: { dashed($0) == "\(language)-US" }) ?? same.first {
        return .some(pick)
    }
    return .unsupported
}

/// Why dictation couldn't start or stopped.
public enum DictationFailure: Sendable {
    case notAllowed, languageNotSupported, audioCapture, network, busy, didNotStart
    /// Stopped by the person, nothing said, or the microphone taken by something else: nothing worth saying.
    case stopped

    public var needsSettings: Bool { self == .notAllowed }
}

/// In words for the person using it; nil when nothing is worth saying.
public func dictationProblem(_ failure: DictationFailure) -> String? {
    switch failure {
    case .notAllowed: "Lantern can't hear you. Turn on the microphone and speech recognition for it in Settings."
    case .languageNotSupported: "Your phone can't turn this language into text yet."
    case .audioCapture: "The microphone isn't working right now."
    case .network: "Dictating needs a connection for this language."
    case .busy: "Dictation is busy. Try again in a moment."
    case .didNotStart: "Dictation didn't start. Try again in a moment."
    case .stopped: nil
    }
}
