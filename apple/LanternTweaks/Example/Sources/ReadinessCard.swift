import LanternTweaks
import SwiftUI

/// The screen being shaped: a readiness card on a warm page. Each number that Lantern may turn is read through `Tweaks`, so the
/// card follows the knob the moment it moves.
struct ReadinessScreen: View {
    var body: some View {
        ZStack {
            Color(red: 0.97, green: 0.95, blue: 0.91).ignoresSafeArea()
            ReadinessCard().padding(24)
        }
    }
}

struct ReadinessCard: View {
    @State private var progress = 0.0

    var body: some View {
        let radius = Tweaks.number("Card radius", default: 18, in: 4...32)
        let padding = Tweaks.number("Padding", default: 16, in: 8...28)
        let _ = Tweaks.haptic("Haptic strength", default: 0.6, in: 0.1...1)
        VStack(alignment: .leading, spacing: 14) {
            Text("Readiness").font(.headline).foregroundStyle(Color(red: 0.4, green: 0.36, blue: 0.3))
            ZStack {
                Circle().stroke(Color(red: 0.95, green: 0.87, blue: 0.72), lineWidth: 18)
                Circle()
                    .trim(from: 0, to: progress)
                    .stroke(Color(red: 0.83, green: 0.53, blue: 0.1), style: StrokeStyle(lineWidth: 18, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text("\(Int((progress * 100).rounded()))").font(.system(size: 56, weight: .bold, design: .rounded))
            }
            .frame(width: 200, height: 200)
            .lanternTag("Ring")
            .frame(maxWidth: .infinity)
            Text("Tap the card to feel it.").font(.footnote).foregroundStyle(.secondary)
        }
        .padding(padding)
        .frame(maxWidth: 340)
        .background(RoundedRectangle(cornerRadius: radius, style: .continuous).fill(.white))
        .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color(red: 0.83, green: 0.53, blue: 0.1).opacity(0.5), lineWidth: 2))
        .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .lanternTag("ReadinessCard")
        .onTapGesture {
            Tweaks.playHaptic()
            replay()
        }
        .onAppear { replay() }
        .onTweakReplay { replay() }
    }

    /// Fills the ring again with the spring's current bounce.
    private func replay() {
        let bounce = Tweaks.number("Spring bounce", default: 0.25, in: 0...0.6)
        progress = 0
        withAnimation(.spring(duration: 0.9, bounce: bounce)) { progress = 0.72 }
    }
}
