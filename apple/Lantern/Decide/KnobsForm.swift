import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Claude names a running app (show_knobs) and the animations it wants a feel for. The card is for someone who has never heard of a
/// "spring": what to do in the app, then one animation at a time, with its name, what to watch and a few plain choices (Snappier,
/// As is, Softer) that play as you pick them. The raw sliders sit behind Fine-tune. A picture of the app, taken after each change
/// and filmed on each Replay, shows what the change did. Keep says what it will do ("Use these 3 changes"); Put it back closes the
/// card with the app as it was. What Keep returns is asked of the app by the Mac, never taken from this card (see
/// src-tauri/src/tweaks.rs). A replay plays as a video in the picture's place, at 1× or ¼×; Replay starts it again at once
/// while the knobs haven't changed. An app that can't show its screen is said to where its picture would be. With Reduce
/// Motion on, numbers change without the rolling effect and a replay shows its last picture.
struct KnobsForm: View {
    let slot: String
    let requestId: String
    let view: KnobsView
    let sending: Bool
    let send: (_ message: String, _ words: String) -> Void
    let putBack: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var width: CGFloat = 0
    @State private var draft: KnobsDraft
    @State private var error: String?
    @State private var keeping = false
    @State private var pump: KnobPump?
    @State private var step = 0
    @State private var fineOpen: Set<Int> = []
    @State private var screen = Screen()
    @State private var settle: Task<Void, Never>?
    @State private var playing: Task<Void, Never>?
    @State private var clip = KnobClipPlayer()
    @State private var speed: Float = 1
    /// What the recording on show ends on: it takes the still picture's place once the video covers it.
    @State private var settled: UIImage?
    /// The pictures of a replay an app without recording sent, to play again.
    @State private var reel: [(at: Int, picture: UIImage)] = []
    @State private var reeling: Task<Void, Never>?
    /// Whether the replay on hand is of the knobs as they are now.
    @State private var fresh = false
    /// Which look at the app is the newest: an older one's answer is let go.
    @State private var looks = 0
    @Environment(\.scenePhase) private var scenePhase
    @State private var turns = 0

    init(slot: String, requestId: String, view: KnobsView, sending: Bool, send: @escaping (String, String) -> Void, putBack: @escaping () -> Void) {
        self.slot = slot
        self.requestId = requestId
        self.view = view
        self.sending = sending
        self.send = send
        self.putBack = putBack
        _draft = State(initialValue: KnobsDraft(view: view))
    }

    /// What the card shows of the app: nothing yet, the picture on its way, a picture, or that none came.
    struct Screen: Equatable {
        enum Phase: Equatable { case none, loading, ready, failed }
        var phase: Phase = .none
        var picture: UIImage?
        var recording = false
    }

    private var steps: [KnobAnimation] { view.steps }
    private var current: KnobAnimation { steps[min(step, steps.count - 1)] }
    /// Side by side (the picture, then the controls) once the card is wide enough, as on an iPad; stacked on a phone.
    private var wide: Bool { width >= 500 }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if !view.instructions.isEmpty { instructions }
            if wide {
                HStack(alignment: .top, spacing: 22) {
                    appPicture.frame(maxWidth: 190)
                    VStack(alignment: .leading, spacing: 16) {
                        header
                        controls
                        problem
                        actions
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                header
                appPicture
                controls
                problem
                actions
            }
        }
        .background(GeometryReader { geo in
            Color.clear
                .onAppear { width = geo.size.width }
                .onChange(of: geo.size.width) { _, new in width = new }
        })
        .onAppear {
            guard pump == nil else { return }
            pump = KnobPump(deliver: { id, value in try await deliver(id, value) },
                            applied: { id, now in draft.applied(id, now) },
                            failed: { error = $0 })
            if view.preview { look() }
        }
        .onDisappear {
            settle?.cancel()
            playing?.cancel()
            reeling?.cancel()
            clip.clear()
            fresh = false
        }
        .onChange(of: scenePhase) { _, phase in
            // A replay you leave isn't picked up part way: it shows where it ends. (Back again, one that arrived while you
            // were away, which iOS doesn't play, does the same.)
            if phase == .background || (phase == .active && clip.stopped) { clip.finish() }
        }
        .onChange(of: clip.ready) { _, ready in
            if ready, let settled { screen.picture = settled }
        }
        .onChange(of: clip.failed) { _, failed in
            guard failed else { return }
            if let settled { screen.picture = settled }
            clip.clear()
            fresh = false
        }
    }

    @ViewBuilder
    private var problem: some View {
        if let error {
            Label(error, systemImage: "exclamationmark.circle").font(.lantern(.footnote)).foregroundStyle(theme.del)
        }
    }

    // MARK: Words and picture

    private var instructions: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("TRY IT").font(.lantern(.caption).weight(.bold)).tracking(0.6).foregroundStyle(theme.accentInk)
            Text(view.instructions).font(.lantern(.callout)).foregroundStyle(theme.ink2).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .copies([("Copy", view.instructions)], margin: 10)
    }

    /// The app's screen, in a frame that keeps the phone's own shape, with its replay playing over it; a quiet sheen while the
    /// first picture comes, and a line in its place when the app can't show it.
    private var appPicture: some View {
        let aspect = screen.picture.map { $0.size.width / max(1, $0.size.height) } ?? 0.46
        return ZStack {
            if view.preview, let picture = screen.picture {
                Image(uiImage: picture)
                    .resizable()
                    .interpolation(.medium)
                    .aspectRatio(contentMode: .fit)
                    .overlay {
                        if let player = clip.player {
                            KnobClipView(player: player) { clip.shown(player) }
                                .opacity(clip.ready ? 1 : 0)
                        }
                    }
                    .overlay(alignment: .bottom) {
                        if screen.recording { RecordingLine().padding(.bottom, 10) }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("The app's screen")
                    .accessibilityValue(screen.recording ? "Recording the replay" : "")
                    .accessibilityAddTraits(.isImage)
            } else if !view.preview || screen.phase == .failed {
                noPicture
            } else {
                PicturePlaceholder(aspect: aspect, state: .loading, corner: 14) {}
            }
        }
        .frame(maxWidth: .infinity)
        .frame(maxHeight: wide ? 420 : 300)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: screen.picture == nil)
    }

    private var noPicture: some View {
        VStack(spacing: 10) {
            Image(systemName: "iphone.slash").font(.title2).foregroundStyle(theme.muted).accessibilityHidden(true)
            Text(knobNoPicture(device: view.device))
                .font(.lantern(.callout)).foregroundStyle(theme.ink2).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            // It may only have failed just now. It plays in the app too: there is no Replay until there is a picture.
            if view.preview {
                Button { tryAgain() } label: {
                    Label("Try again", systemImage: "arrow.clockwise")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.accentInk)
                        .padding(.horizontal, 18).frame(minHeight: 44)
                        .background(theme.accentSoft, in: Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity)
        .background(theme.palette == .dark ? Color.white.opacity(0.06) : theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    // MARK: Controls

    /// What to watch without a full stop or spaces at its end (the card adds its own).
    private static func finished(_ watch: String) -> String {
        watch.trimmingCharacters(in: CharacterSet(charactersIn: ". \n"))
    }

    /// Which animation this is: its place among them, its name and what to watch.
    private var header: some View {
        let animation = current
        return VStack(alignment: .leading, spacing: 6) {
            if steps.count > 1 { pager }
            // The words alone, not the pager's chevrons.
            VStack(alignment: .leading, spacing: 6) {
                if !animation.name.isEmpty {
                    Text(animation.name).font(.lantern(.heading).weight(.semibold)).foregroundStyle(theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                }
                if !animation.watch.isEmpty {
                    Text("Watch \(Self.finished(animation.watch)).")
                        .font(.lantern(.callout)).foregroundStyle(theme.ink2).fixedSize(horizontal: false, vertical: true)
                }
            }
            .copies([("Copy", [animation.name, animation.watch].filter { !$0.isEmpty }.joined(separator: "\n"))], margin: 10)
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: step)
    }

    /// The plain choices, Fine-tune (with Replay beside it) and, when it is open, the sliders.
    private var controls: some View {
        let animation = current
        let choices = knobChoices(animation, in: view)
        let chosen = chosenNow(choices, draft: draft)
        return VStack(alignment: .leading, spacing: 12) {
            if !choices.isEmpty {
                ChoiceRow(labels: choices.map(\.label), chosen: chosen) { index in pick(choices[index]) }
                if chosen == nil {
                    Text("Set by hand below.").font(.lantern(.footnote)).foregroundStyle(theme.muted)
                }
            }
            fine(animation, hasChoices: !choices.isEmpty, custom: !choices.isEmpty && chosen == nil)
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: step)
    }

    /// "1 of 3" with a chevron each side; each is drawn, never a glyph.
    private var pager: some View {
        HStack(spacing: 0) {
            Text("\(step + 1) of \(steps.count)").font(.lantern(.footnote).weight(.semibold)).foregroundStyle(theme.muted).monospacedDigit()
            Spacer(minLength: 0)
            Chevron(forward: false, enabled: step > 0, label: "Previous animation") { go(step - 1) }
            Chevron(forward: true, enabled: step < steps.count - 1, label: "Next animation") { go(step + 1) }
        }
        .padding(.trailing, -12)
        .frame(height: 30)
    }

    private func go(_ to: Int) {
        guard (0 ..< steps.count).contains(to) else { return }
        step = to
    }

    /// Fine-tune: the animation's own sliders, each with its hint. Always showing when the step has no plain choices.
    @ViewBuilder
    private func fine(_ animation: KnobAnimation, hasChoices: Bool, custom: Bool) -> some View {
        let knobs = animation.knobs.compactMap { id in view.knobs.first { $0.id == id } }
        if !hasChoices {
            VStack(spacing: 16) {
                ForEach(knobs, id: \.id) { row($0) }
                if canReplay { HStack(spacing: 10) { Spacer(minLength: 0); speedControl; replayButton } }
            }
        } else {
            let open = fineOpen.contains(step) || custom
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Button {
                        withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) {
                            if fineOpen.contains(step) { fineOpen.remove(step) } else { fineOpen.insert(step) }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Text("Fine-tune").font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink2)
                            Chevron.Mark(forward: true).stroke(theme.muted, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                                .frame(width: 7, height: 12)
                                .rotationEffect(.degrees(open ? 90 : 0))
                        }
                        .frame(minHeight: 44)
                        .padding(.trailing, 12)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(open ? "Open" : "Closed")
                    Spacer(minLength: 8)
                    if canReplay {
                        speedControl
                        replayButton
                    }
                }
                if open {
                    VStack(spacing: 16) { ForEach(knobs, id: \.id) { row($0) } }
                        .padding(16)
                        .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .transition(.opacity)
                }
            }
        }
    }

    private func row(_ knob: Knob) -> some View {
        let shown = draft.value(knob.id) ?? knob.value
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(knob.id).font(.lantern(.callout)).foregroundStyle(theme.ink)
                Spacer()
                Text(knobShown(min: knob.min, max: knob.max, shown))
                    .font(.lantern(.callout).monospacedDigit())
                    .foregroundStyle(theme.ink2)
                    .contentTransition(reduceMotion ? .identity : .numericText())
            }
            if let hint = view.hints[knob.id] {
                Text(hint).font(.lantern(.footnote)).foregroundStyle(theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            Slider(value: Binding(get: { shown }, set: { turn(knob.id, $0) }), in: knob.min ... knob.max, step: knobStep(min: knob.min, max: knob.max))
                .tint(theme.accent)
                .accessibilityLabel(knob.id)
        }
    }

    /// Replay and its speed aren't there until there is a picture, for an app that has one to show: without one, Try again is
    /// the one thing to press.
    private var canReplay: Bool { !view.preview || screen.picture != nil }

    private var replayButton: some View {
        Button { replay() } label: {
            HStack(spacing: 8) {
                Image(systemName: "arrow.counterclockwise").font(.system(size: 14, weight: .semibold))
                Text("Replay").font(.lantern(.callout).weight(.semibold))
            }
            .foregroundStyle(theme.accentInk)
            .padding(.horizontal, 16).frame(minHeight: 44)
            .background(theme.accentSoft, in: Capsule())
            .fixedSize()
        }
        .buttonStyle(.plain)
        .disabled(sending || keeping || screen.recording)
        .opacity(sending || screen.recording ? 0.5 : 1)
        .accessibilityHint(view.preview ? "Plays the animation again and shows it here" : "Plays the animation again in the app")
    }

    /// 1× or ¼×: a slow look is how a spring is judged. Quiet, beside Replay; not there when nothing plays here.
    @ViewBuilder
    private var speedControl: some View {
        if view.preview && !reduceMotion {
            HStack(spacing: 0) {
                ForEach([(Float(1), "1×", "Normal speed"), (Float(0.25), "¼×", "Quarter speed")], id: \.1) { rate, label, name in
                    let on = speed == rate
                    Button {
                        speed = rate
                        restart()
                    } label: {
                        Text(label)
                            .font(.lantern(.footnote).weight(on ? .semibold : .medium)).monospacedDigit()
                            .foregroundStyle(on ? theme.ink : theme.muted)
                            .frame(minWidth: 40, minHeight: 38)
                            .background { if on { Capsule().fill(theme.palette == .dark ? Color.white.opacity(0.15) : Color.white) } }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(name)
                    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                }
            }
            .padding(3)
            .background(Capsule().fill(theme.palette == .dark ? Color.white.opacity(0.06) : theme.surface))
            .overlay(Capsule().stroke(theme.line, lineWidth: 0.5))
            .fixedSize()
        }
    }

    private var actions: some View {
        let changed = changedCount(draft)
        return VStack(spacing: 6) {
            Button { keep() } label: {
                Text(keepWords(changed))
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.onAccent)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(theme.accent, in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(sending || keeping)
            QuietAction(label: "Put it back as it was", disabled: sending) { putBack() }
                .frame(maxWidth: .infinity)
        }
    }

    // MARK: Doing things

    private func pick(_ choice: KnobChoice) {
        for (id, value) in choice.values.sorted(by: { $0.key < $1.key }) { turn(id, value, look: false) }
        replay()
    }

    private func turn(_ id: String, _ value: Double, look again: Bool = true) {
        guard let held = draft.turn(id, to: value) else { return }
        fresh = false
        turns += 1
        pump?.turn(id, to: held)
        if again && view.preview { lookSoon() }
    }

    private func deliver(_ id: String, _ value: Double) async throws -> Double {
        #if DEBUG
            if Fixture.requested != nil {
                FixtureKnobs.values[id] = value
                return value
            }
        #endif
        return try await model.sync.tweakSet(slot, requestId: requestId, id: id, value: value)
    }

    /// A slider has stopped: a moment later, a new picture of the app.
    private func lookSoon() {
        settle?.cancel()
        settle = Task {
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await pump?.landed()
            guard !Task.isCancelled, !screen.recording else { return }
            await look(replay: false)
        }
    }

    private func look() {
        Task { await look(replay: false) }
    }

    private func tryAgain() {
        Task {
            await look(replay: false)
            await plain()
        }
    }

    private func replay() {
        // Nothing turned since it was recorded: it starts again from here, at once, and plays in the app beside it.
        if fresh && !screen.recording && !reduceMotion && (clip.player != nil || reel.count > 1) {
            restart()
            Task { await plain() }
            return
        }
        playing?.cancel()
        settle?.cancel()
        playing = Task {
            await pump?.landed()
            guard !Task.isCancelled else { return }
            if view.preview {
                await look(replay: true)
            } else {
                await plain()
            }
        }
    }

    /// The replay on hand, from its start, at the speed chosen.
    private func restart() {
        if clip.player != nil { clip.restart(rate: speed) } else { playReel() }
    }

    /// Plays the pictures of a replay, as far apart as they were taken (further, slowed down).
    private func playReel() {
        reeling?.cancel()
        guard reel.count > 1 else { return }
        let frames = reel, rate = Double(speed)
        reeling = Task {
            let began = ContinuousClock.now
            for frame in frames {
                let wait = Duration.milliseconds(Int(Double(frame.at) / rate)) - (ContinuousClock.now - began)
                if wait > .zero { try? await Task.sleep(for: wait) }
                guard !Task.isCancelled else { return }
                screen.picture = frame.picture
            }
        }
    }

    /// Replay just plays the animation in the app.
    private func plain() async {
        #if DEBUG
            if Fixture.requested != nil { return }
        #endif
        do {
            try await model.sync.tweakReplay(slot, requestId: requestId)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func answer(replay: Bool) async throws -> RemoteTweakPreview {
        #if DEBUG
            if Fixture.requested != nil { return try await FixtureKnobs.preview(replay: replay) }
        #endif
        return try await model.sync.tweakPreview(slot, requestId: requestId, replay: replay)
    }

    /// Asks the Mac for the app's screen: one picture, or a replay, played in the frame (a video, or pictures by their own
    /// times). The last picture stays until the new one is whole.
    private func look(replay: Bool) async {
        looks += 1
        let mine = looks, turned = turns
        if screen.picture == nil { screen.phase = .loading }
        screen.recording = replay
        defer { if mine == looks { screen.recording = false } }
        do {
            let said = try await answer(replay: replay)
            guard mine == looks, !Task.isCancelled else { return }
            let taken = said.frames.compactMap { frame -> (at: Int, picture: UIImage)? in
                guard let data = Data(base64Encoded: frame.data), let picture = UIImage(data: data) else { return nil }
                return (frame.atMs, picture)
            }.sorted { $0.at < $1.at }
            // Nothing at all: a newer look from this phone took its place.
            guard let last = taken.last else {
                screen.phase = screen.picture == nil ? .failed : .ready
                return
            }
            error = nil
            screen.phase = .ready
            reeling?.cancel()
            if replay && !reduceMotion, let video = said.video, let data = knobClipData(video.data), clip.load(data, rate: speed) {
                reel = []
                settled = last.picture
                if screen.picture == nil { screen.picture = last.picture }
                fresh = turned == turns
                return
            }
            clip.clear()
            reel = replay && !reduceMotion && said.video == nil ? taken : []
            fresh = replay && turned == turns
            if reel.count > 1 { playReel() } else { screen.picture = last.picture }
        } catch is CancellationError {
            // Another change took over.
        } catch {
            guard mine == looks else { return }
            screen.phase = screen.picture == nil ? .failed : .ready
            if screen.picture != nil {
                self.error = error.localizedDescription
            } else if replay {
                // With nothing to show here, what was asked for still plays where the card says to watch it.
                await plain()
            }
        }
    }

    private func keep() {
        keeping = true
        Task {
            // What is still on its way goes first, so Keep keeps what is on screen.
            await pump?.landed()
            keeping = false
            if pump?.failed == true { return }
            send(keepAnswer, answerWords(keepAnswer, labels: []))
        }
    }
}

// MARK: Parts

/// The quiet sign that the next replay is being recorded: a short line that breathes at the picture's foot.
private struct RecordingLine: View {
    @State private var dim = false
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Capsule()
            .fill(theme.accent)
            .frame(width: 36, height: 4)
            .opacity(dim ? 0.3 : 1)
            .scaleEffect(x: dim ? 0.6 : 1)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.55).repeatForever(autoreverses: true)) { dim = true }
            }
    }
}

/// The choices of an animation, side by side as a segmented control when there are up to four and in a row you can scroll when
/// there are more. The one the knobs are on is marked; when they are somewhere between, none is.
private struct ChoiceRow: View {
    let labels: [String]
    let chosen: Int?
    let pick: (Int) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        if labels.count <= 4 {
            HStack(spacing: 0) {
                ForEach(Array(labels.enumerated()), id: \.offset) { index, label in
                    let on = chosen == index
                    Button { pick(index) } label: {
                        Text(label)
                            .font(.subheadline.weight(on ? .semibold : .medium))
                            .foregroundStyle(on ? theme.ink : theme.muted)
                            .lineLimit(1).minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity, minHeight: 40)
                            .background { if on { Capsule().fill(theme.palette == .dark ? Color.white.opacity(0.15) : Color.white).shadow(color: .black.opacity(theme.palette == .dark ? 0 : 0.08), radius: 3, y: 1) } }
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                }
            }
            .padding(3)
            .background(Capsule().fill(theme.palette == .dark ? Color.white.opacity(0.06) : theme.surface))
            .overlay(Capsule().stroke(theme.line, lineWidth: 0.5))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Choices")
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(labels.enumerated()), id: \.offset) { index, label in
                        let on = chosen == index
                        Button { pick(index) } label: {
                            Text(label).font(.subheadline.weight(on ? .semibold : .medium))
                                .foregroundStyle(on ? theme.onAccent : theme.ink2)
                                .padding(.horizontal, 16).frame(minHeight: 40)
                                .background(on ? theme.accent : theme.surface, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    }
                }
            }
        }
    }
}

/// A chevron button, drawn.
private struct Chevron: View {
    let forward: Bool
    let enabled: Bool
    let label: String
    let action: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: action) {
            Mark(forward: forward)
                .stroke(enabled ? theme.ink2 : theme.faint, style: StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
                .frame(width: 8, height: 14)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(label)
    }

    // nonisolated: the app's types are main-actor by default, and Shape's path(in:) is called off it (Xcode 27.2 refuses otherwise).
    nonisolated struct Mark: Shape {
        let forward: Bool

        func path(in rect: CGRect) -> Path {
            var path = Path()
            let (near, far) = forward ? (rect.minX, rect.maxX) : (rect.maxX, rect.minX)
            path.move(to: CGPoint(x: near, y: rect.minY))
            path.addLine(to: CGPoint(x: far, y: rect.midY))
            path.addLine(to: CGPoint(x: near, y: rect.maxY))
            return path
        }
    }
}
