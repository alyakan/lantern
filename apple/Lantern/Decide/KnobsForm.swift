import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Claude names a running app (show_knobs) and the animations it wants a feel for. The card is for someone who has never heard of a
/// "spring": what to do in the app, then one animation at a time, with its name, what to watch and a few plain choices (Snappier,
/// As is, Softer) that play as you pick them. The raw sliders sit behind Fine-tune. A picture of the app, taken after each change
/// and filmed on each Replay, shows what the change did. Keep says what it will do ("Use these 3 changes"); Put it back closes the
/// card with the app as it was. What Keep returns is asked of the app by the Mac, never taken from this card (see
/// src-tauri/src/tweaks.rs). With Reduce Motion on, numbers change without the rolling effect and a film shows its last picture.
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

    init(slot: String, requestId: String, view: KnobsView, sending: Bool, send: @escaping (String, String) -> Void, putBack: @escaping () -> Void) {
        self.slot = slot
        self.requestId = requestId
        self.view = view
        self.sending = sending
        self.send = send
        self.putBack = putBack
        _draft = State(initialValue: KnobsDraft(view: view))
    }

    /// What the card shows of the app: nothing yet, the picture on its way, a picture, or why none came.
    struct Screen: Equatable {
        enum Phase: Equatable { case none, loading, ready, failed(String) }
        var phase: Phase = .none
        var picture: UIImage?
        var playingFilm = false
    }

    private var steps: [KnobAnimation] { view.steps }
    private var current: KnobAnimation { steps[min(step, steps.count - 1)] }
    /// Side by side (the picture, then the controls) once the card is wide enough, as on an iPad; stacked on a phone.
    private var wide: Bool { width >= 500 }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if !view.instructions.isEmpty { instructions }
            if wide && view.preview {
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
                if view.preview { appPicture }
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

    /// The app's screen as it is now, in a frame that keeps the phone's own shape; a quiet sheen while it comes, a line if it didn't.
    private var appPicture: some View {
        let aspect = screen.picture.map { $0.size.width / max(1, $0.size.height) } ?? 0.46
        return ZStack {
            if let picture = screen.picture {
                Image(uiImage: picture)
                    .resizable()
                    .interpolation(.medium)
                    .aspectRatio(contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
                    .accessibilityLabel("The app's screen")
            } else if case let .failed(words) = screen.phase {
                VStack(spacing: 10) {
                    Image(systemName: "iphone.slash").font(.title2).foregroundStyle(theme.muted)
                    Text(words).font(.lantern(.callout)).foregroundStyle(theme.ink2).multilineTextAlignment(.center)
                    Button { look() } label: {
                        Label("Try again", systemImage: "arrow.clockwise")
                            .font(.lantern(.callout).weight(.semibold))
                            .foregroundStyle(theme.accentInk)
                            .padding(.horizontal, 18).frame(minHeight: 44)
                            .background(theme.accentSoft, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                .padding(20)
                .frame(maxWidth: .infinity)
                .aspectRatio(1.2, contentMode: .fit)
                .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else {
                PicturePlaceholder(aspect: aspect, state: .loading, corner: 14) {}
            }
        }
        .frame(maxWidth: .infinity)
        .frame(maxHeight: wide ? 380 : 230)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: screen.picture == nil)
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
                HStack { Spacer(minLength: 0); replayButton }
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
                    Spacer(minLength: 0)
                    replayButton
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

    private var replayButton: some View {
        Button { replay() } label: {
            HStack(spacing: 8) {
                Image(systemName: "arrow.counterclockwise").font(.system(size: 14, weight: .semibold))
                Text("Replay").font(.lantern(.callout).weight(.semibold))
            }
            .foregroundStyle(theme.accentInk)
            .padding(.horizontal, 18).frame(minHeight: 44)
            .background(theme.accentSoft, in: Capsule())
        }
        .buttonStyle(.plain)
        .disabled(sending || keeping || screen.playingFilm)
        .opacity(sending || screen.playingFilm ? 0.5 : 1)
        .accessibilityHint(view.preview ? "Plays the animation again and shows it here" : "Plays the animation again in the app")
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
            guard !Task.isCancelled, !screen.playingFilm else { return }
            await look(replay: false)
        }
    }

    private func look() {
        Task { await look(replay: false) }
    }

    private func replay() {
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

    /// The app has no way to show itself: Replay just plays the animation there.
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

    private func frames(replay: Bool) async throws -> [RemoteFrame] {
        #if DEBUG
            if Fixture.requested != nil { return FixtureKnobs.frames(replay: replay) }
        #endif
        return try await model.sync.tweakPreview(slot, requestId: requestId, replay: replay)
    }

    /// Asks the Mac for the app's screen: one picture, or the pictures of a replay, played in the frame by their own times.
    private func look(replay: Bool) async {
        if screen.picture == nil { screen.phase = .loading }
        if replay { screen.playingFilm = true }
        defer { screen.playingFilm = false }
        do {
            let taken = try await frames(replay: replay).compactMap { frame -> (Int, UIImage)? in
                guard let data = Data(base64Encoded: frame.data), let picture = UIImage(data: data) else { return nil }
                return (frame.atMs, picture)
            }.sorted { $0.0 < $1.0 }
            guard !Task.isCancelled else { return }
            guard let last = taken.last else {
                screen.phase = screen.picture == nil ? .failed("The app's screen didn't come.") : .ready
                return
            }
            error = nil
            if replay && taken.count > 1 && !reduceMotion {
                let began = ContinuousClock.now
                for (at, picture) in taken {
                    let wait = Duration.milliseconds(at) - (ContinuousClock.now - began)
                    if wait > .zero { try? await Task.sleep(for: wait) }
                    guard !Task.isCancelled else { return }
                    screen.picture = picture
                }
            }
            screen.picture = last.1
            screen.phase = .ready
        } catch is CancellationError {
            // Another change took over.
        } catch {
            screen.phase = screen.picture == nil ? .failed(error.localizedDescription) : .ready
            if screen.picture != nil { self.error = error.localizedDescription }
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
