import AVFoundation
import LanternView
import Observation
import Speech
import UIKit

/// Dictation into the message box: the microphone on, what is said written into the box (after what is already there) as it is
/// heard. It listens on the phone where it can, and otherwise Apple's speech service writes it out; nothing goes to the Mac.
/// It ends by itself after `dictationSilenceMs` of silence, when the person types in the box (`cancel`), and when the box goes.
/// What it writes is worked out in LanternView's Dictation.swift.
@MainActor
@Observable
final class Dictation {
    /// The microphone is on (or getting ready).
    private(set) var listening = false
    /// Words are being heard.
    private(set) var ready = false
    private(set) var problem: String?

    @ObservationIgnored private var state: Dictated?
    @ObservationIgnored private var write: ((String) -> Void)?
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var silence: Task<Void, Never>?
    /// What dictation last put in the box: anything else there was typed by hand.
    @ObservationIgnored private(set) var lastWritten: String?

    var available: Bool { SFSpeechRecognizer() != nil }

    func start(from box: String, write: @escaping (String) -> Void) async {
        guard state == nil else { return }
        problem = nil
        guard await allowed() else { return fail(.notAllowed) }
        let languages = SFSpeechRecognizer.supportedLocales().map { $0.identifier(.bcp47) }
        let recognizer: SFSpeechRecognizer?
        switch pickLanguage(Locale.current.identifier(.bcp47), languages) {
        case .unsupported: return fail(.languageNotSupported)
        case .phoneDecides: recognizer = SFSpeechRecognizer()
        case let .some(language): recognizer = SFSpeechRecognizer(locale: Locale(identifier: language))
        }
        guard let recognizer, recognizer.isAvailable else { return fail(.network) }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        let engine = AVAudioEngine()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let input = engine.inputNode
            input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0), block: feeding(request))
            engine.prepare()
            try engine.start()
        } catch {
            engine.inputNode.removeTap(onBus: 0)
            return fail(.audioCapture)
        }
        self.engine = engine
        self.request = request
        self.write = write
        state = beginDictation(box)
        lastWritten = box
        listening = true
        task = recognizer.recognitionTask(with: request, resultHandler: hearing { [weak self] words, isFinal, ended, failed in
            self?.heard(words, isFinal: isFinal, ended: ended, failed: failed)
        })
        arm()
    }

    /// Ends it and keeps what was heard; the recognizer's last words still arrive.
    func stop() {
        guard state != nil else { return }
        silence?.cancel()
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        request?.endAudio()
    }

    /// Drops it at once (the person typed, or the box went away).
    func cancel() {
        guard state != nil else { return }
        task?.cancel()
        finish()
    }

    func dismiss() { problem = nil }

    private func heard(_ words: String?, isFinal: Bool, ended: Bool, failed: Bool) {
        guard let current = state else { return }
        if let words {
            if !ready {
                ready = true
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            let next = dictate(current, words, isFinal: isFinal, ended: ended)
            state = next
            lastWritten = next.shown
            write?(next.shown)
            arm()
        }
        // An error after words (the person stopped, or went quiet) needs no words of its own.
        if isFinal || failed { finish() }
    }

    private func arm() {
        silence?.cancel()
        silence = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(dictationSilenceMs))
            if !Task.isCancelled { self?.stop() }
        }
    }

    private func finish() {
        silence?.cancel()
        silence = nil
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        engine = nil
        request = nil
        task = nil
        state = nil
        write = nil
        listening = false
        ready = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func fail(_ failure: DictationFailure) {
        finish()
        problem = dictationProblem(failure)
    }

    private func allowed() async -> Bool {
        let speech = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization(answered(c))
        }
        guard speech else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }
}

/// Speech answers the permission question on its own queue. Written inline in the class above, this closure was taken for
/// main-actor code and Swift stopped the app the moment the mic was tapped (build 126).
private nonisolated func answered(_ c: CheckedContinuation<Bool, Never>) -> (SFSpeechRecognizerAuthorizationStatus) -> Void {
    { c.resume(returning: $0 == .authorized) }
}

// The microphone and the recognizer call back on their own threads: these closures are made outside the main actor, so
// Swift doesn't take them for main-actor code and stop the app when they run elsewhere.

private nonisolated func feeding(_ request: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
    nonisolated(unsafe) let request = request
    return { buffer, _ in request.append(buffer) }
}

private nonisolated func hearing(_ heard: @escaping @MainActor (String?, Bool, Bool, Bool) -> Void) -> (SFSpeechRecognitionResult?, Error?) -> Void {
    { result, error in
        let words = result?.bestTranscription.formattedString
        let isFinal = result?.isFinal ?? false
        // Set on the last guess at a stretch, when a pause ended it: the next result begins again with only the new words.
        let ended = result?.speechRecognitionMetadata != nil
        let failed = error != nil
        Task { @MainActor in heard(words, isFinal, ended, failed) }
    }
}
