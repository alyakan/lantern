import LanternView
import SwiftUI

/// The buttons under a step's page: side by side while each label fits on one line, else one under the other with the primary
/// one on top, so no word is ever broken.
struct PageButtons: View {
    let actions: [PageAction]
    let tap: (PageAction) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                ForEach(actions, id: \.label) { button($0, stacked: false) }
            }
            VStack(spacing: 10) {
                ForEach(actions.filter(\.primary) + actions.filter { !$0.primary }, id: \.label) { button($0, stacked: true) }
            }
        }
    }

    private func button(_ action: PageAction, stacked: Bool) -> some View {
        // Side by side a label keeps to one line, which is what tells ViewThatFits whether they fit.
        let shape = stacked ? AnyShape(RoundedRectangle(cornerRadius: 22, style: .continuous)) : AnyShape(Capsule())
        return Button { tap(action) } label: {
            Text(action.label)
                .font(.lantern(.callout).weight(.semibold))
                .foregroundStyle(action.primary ? theme.onAccent : theme.ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: !stacked, vertical: true)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity)
                // Inside the label, so the whole pill takes the tap.
                .background(action.primary ? theme.accent : theme.raised, in: shape)
                .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(action.reply == nil && action.go == nil)
    }
}
