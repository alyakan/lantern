import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Claude names a running app (show_knobs): each knob it has is a slider that turns the real app as it moves. Replay plays the
/// animation again, Keep hands the values to Claude, and Put it back closes the card with the app as it was. What Keep returns is
/// asked of the app by the Mac, never taken from this card (see src-tauri/src/tweaks.rs). With Reduce Motion on, numbers change
/// without the rolling effect.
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
    @State private var draft: KnobsDraft
    @State private var error: String?
    @State private var keeping = false
    @State private var pump: KnobPump?

    init(slot: String, requestId: String, view: KnobsView, sending: Bool, send: @escaping (String, String) -> Void, putBack: @escaping () -> Void) {
        self.slot = slot
        self.requestId = requestId
        self.view = view
        self.sending = sending
        self.send = send
        self.putBack = putBack
        _draft = State(initialValue: KnobsDraft(view: view))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(view.app).font(.lantern(.callout)).foregroundStyle(theme.muted)

            VStack(spacing: 14) {
                ForEach(view.knobs, id: \.id) { knob in
                    row(knob)
                }
            }
            .padding(16)
            .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            if let error {
                Label(error, systemImage: "exclamationmark.circle").font(.lantern(.footnote)).foregroundStyle(theme.del)
            }

            VStack(spacing: 6) {
                Button {
                    keep()
                } label: {
                    Text("Keep")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(theme.accent, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(sending || keeping)
                HStack(spacing: 18) {
                    QuietAction(label: "Replay", disabled: sending) { replay() }
                    QuietAction(label: "Put it back", disabled: sending) { putBack() }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .onAppear {
            guard pump == nil else { return }
            pump = KnobPump(deliver: { id, value in try await deliver(id, value) },
                            applied: { id, now in draft.applied(id, now) },
                            failed: { error = $0 })
        }
    }

    private func row(_ knob: Knob) -> some View {
        let shown = draft.value(knob.id) ?? knob.value
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(knob.id).font(.lantern(.callout)).foregroundStyle(theme.ink)
                Spacer()
                Text(knobShown(min: knob.min, max: knob.max, shown))
                    .font(.lantern(.callout).monospacedDigit())
                    .foregroundStyle(theme.ink2)
                    .contentTransition(reduceMotion ? .identity : .numericText())
            }
            Slider(value: Binding(get: { shown }, set: { turn(knob.id, $0) }), in: knob.min ... knob.max, step: knobStep(min: knob.min, max: knob.max))
                .tint(theme.accent)
                .accessibilityLabel(knob.id)
        }
    }

    private func turn(_ id: String, _ value: Double) {
        guard let held = draft.turn(id, to: value) else { return }
        pump?.turn(id, to: held)
    }

    private func deliver(_ id: String, _ value: Double) async throws -> Double {
        #if DEBUG
            if Fixture.requested != nil { return value }
        #endif
        return try await model.sync.tweakSet(slot, requestId: requestId, id: id, value: value)
    }

    private func replay() {
        Task {
            await pump?.landed()
            #if DEBUG
                if Fixture.requested != nil { return }
            #endif
            do {
                try await model.sync.tweakReplay(slot, requestId: requestId)
            } catch {
                self.error = error.localizedDescription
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
