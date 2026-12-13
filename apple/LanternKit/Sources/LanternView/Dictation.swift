import Foundation

// Dictation into the message box (mobile/src/view/dictation.ts): what is heard is written in after what is already there, a
// finished stretch is kept and the next adds to it, and a leading "!" is never written (it would make the box a terminal).

/// Where dictation stands.
public struct Dictated: Equatable, Sendable {
    /// What was in the box before, plus every stretch the recognizer has finished with.
    public var kept: String
    /// The stretch it is still working on (it changes as more is heard).
    public var heard: String
    /// What the box says as a result.
    public var shown: String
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
public func beginDictation(_ box: String) -> Dictated { Dictated(kept: box, heard: "", shown: box) }

/// What a result from the recognizer does to the box.
public func dictate(_ state: Dictated, _ transcript: String, isFinal: Bool) -> Dictated {
    var words = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
    while words.hasPrefix("!") { words.removeFirst() }
    words = words.trimmingCharacters(in: .whitespaces)
    let kept = isFinal ? join(state.kept, words) : state.kept
    let heard = isFinal ? "" : words
    return Dictated(kept: kept, heard: heard, shown: join(kept, heard))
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
