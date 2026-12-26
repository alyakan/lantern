import LanternView
import SwiftUI

/// A coordinator's update: one sentence, what is done, and what needs you, each line opening the thread it is about. All it wrote is
/// under "Read it all".
struct UpdateCard: View {
    let row: UpdateRow
    let open: ((String) -> Void)?
    #if DEBUG
        @State private var whole = Fixture.updateOpen
    #else
        @State private var whole = false
    #endif
    @Environment(\.theme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceSetting

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(row.headline)
                .font(.lantern(.heading))
                .foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
            if !row.done.isEmpty { group("Done", icon: "checkmark.circle.fill", tint: theme.done, lines: row.done) }
            if row.needs.contains(where: { $0.kind != .problem }) {
                group("Needs you", icon: "hand.raised.fill", tint: theme.attn, lines: row.needs, strong: true)
            } else if !row.needs.isEmpty {
                group("Still open", icon: "exclamationmark.triangle.fill", tint: theme.del, lines: row.needs)
            }
            if row.hasWords {
                Button {
                    withAnimation(Motion.reduced(reduceSetting) ? nil : .snappy(duration: 0.3)) { whole.toggle() }
                } label: {
                    HStack(spacing: 5) {
                        Text(whole ? "Show less" : row.more > 0 ? "Read it all, \(row.more) more inside" : "Read it all")
                        Image(systemName: "chevron.down")
                            .font(.system(size: 11, weight: .semibold))
                            .rotationEffect(.degrees(whole ? 180 : 0))
                    }
                    .font(.lantern(.footnote).weight(.medium))
                    .foregroundStyle(theme.muted)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.vertical, -8)
            }
            if whole {
                MarkdownView(text: row.item.text, message: row.item.text)
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func group(_ title: String, icon: String, tint: Color, lines: [UpdateLine], strong: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Label(title, systemImage: icon)
                .font(.lantern(.footnote).weight(.semibold))
                .foregroundStyle(tint)
                .padding(.top, 12)
                .padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                UpdateLineRow(line: line, warned: strong && line.kind == .problem, open: line.thread.flatMap { name in open.map { open in { open(name) } } })
            }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(strong ? tint.opacity(0.55) : theme.line, lineWidth: strong ? 1 : 0.5))
        .accessibilityElement(children: .contain)
    }
}

/// The thread's name, then what is said of it, as one line of words; a problem among what needs you has its own sign.
private struct UpdateLineRow: View {
    let line: UpdateLine
    let warned: Bool
    let open: (() -> Void)?
    @Environment(\.theme) private var theme

    var body: some View {
        if let open {
            Button(action: open) { words }
                .buttonStyle(.plain)
                .accessibilityHint("Opens this thread")
        } else {
            words
        }
    }

    private var words: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if warned {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.del)
                    .accessibilityLabel("Still open")
            }
            said
                .font(.lantern(.callout))
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if open != nil {
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(theme.faint)
            }
        }
        .padding(.vertical, 6)
        .frame(minHeight: open == nil ? nil : 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var said: Text {
        guard let thread = line.thread else { return Text(line.text).foregroundStyle(theme.ink) }
        return Text("\(Text(thread).fontWeight(.semibold).foregroundStyle(theme.ink))  \(Text(line.text).foregroundStyle(theme.ink2))")
    }
}
