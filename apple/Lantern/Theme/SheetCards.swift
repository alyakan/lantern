import SwiftUI

/// What sits on a sheet's glass: white with a hairline edge in light, iOS's raised grey in dark, lifted a little off the sheet
/// (the Saffron & Ink settings board's card). Without it a sheet's rows sit straight on the glass and read flat.
struct SheetCard: ViewModifier {
    var radius: CGFloat = 18
    @Environment(\.theme) private var theme
    @Environment(\.colorScheme) private var scheme
    @Environment(\.onPage) private var onPage

    func body(content: Content) -> some View {
        let dark = scheme == .dark
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .background(theme.card(onPage: onPage), in: shape)
            .overlay(shape.strokeBorder(dark ? Color.white.opacity(0.08) : theme.line, lineWidth: dark ? 0.5 : 1))
            .shadow(color: dark ? .black.opacity(0.4) : Color(hex: "#1a1712").opacity(0.06), radius: dark ? 4 : 5, y: 3)
    }
}

extension View {
    func sheetCard(radius: CGFloat = 18) -> some View { modifier(SheetCard(radius: radius)) }
}

/// The small grey capitals over a card.
struct Eyebrow: View {
    let text: String
    @Environment(\.theme) private var theme

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(.system(size: 13, weight: .semibold))
            .tracking(0.26)
            .textCase(.uppercase)
            .foregroundStyle(theme.muted)
            .padding(.leading, 4)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A label over a card of rows, a hairline between them from where their words start, and a line under it when there is
/// something to say. Each row draws its own padding (`settingsRow()`), so a row with a line under it grows as it needs.
struct SettingsGroup<Content: View>: View {
    var label: String?
    var footer: String?
    @ViewBuilder var content: Content
    @Environment(\.theme) private var theme

    var body: some View {
        // A group with no rows (nothing to set on this Mac) isn't drawn at all, label and all.
        Group(subviews: content) { rows in
            if !rows.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    if let label { Eyebrow(label) }
                    VStack(spacing: 0) {
                        ForEach(rows.indices, id: \.self) { i in
                            if i > 0 { Rectangle().fill(theme.line).frame(height: 0.5).padding(.leading, 14) }
                            rows[i]
                        }
                    }
                    .sheetCard()
                    if let footer {
                        Text(footer)
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.faint)
                            .padding(.horizontal, 6)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }
}

extension View {
    /// A settings row's room: 14 at the sides, at least 48 high.
    func settingsRow() -> some View {
        padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .contentShape(Rectangle())
    }
}

/// A setting that is only read: its name, and its value at the right.
struct ValueRow: View {
    let title: String
    let value: String
    @Environment(\.theme) private var theme

    init(_ title: String, value: String) {
        self.title = title
        self.value = value
    }

    var body: some View {
        HStack(spacing: 8) {
            Text(title).foregroundStyle(theme.ink)
            Spacer(minLength: 8)
            Text(value).foregroundStyle(theme.muted).lineLimit(1)
        }
        .font(.lantern(.body))
        .settingsRow()
        .accessibilityElement(children: .combine)
    }
}

/// What can't be undone, at the sheet's foot: red words, and what it does under them (the board's Unpair).
struct FootAction: View {
    let title: String
    let note: String?
    var disabled = false
    let action: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(spacing: 2) {
            Button(role: .destructive, action: action) {
                Text(title)
                    .font(.lantern(.body).weight(.semibold))
                    .foregroundStyle(disabled ? theme.faint : theme.del)
                    .frame(minHeight: 44)
                    .padding(.horizontal, 16)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(disabled)
            if let note {
                Text(note)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.faint)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 6)
    }
}
