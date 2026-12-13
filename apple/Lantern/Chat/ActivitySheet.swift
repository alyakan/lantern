import LanternView
import SwiftUI

/// What a run of steps did and said, one line each in the order it happened.
struct ActivitySheet: View {
    let row: StepsRow
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(row.entries) { entry in
                    switch entry {
                    case let .step(step):
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: icon(step.group))
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(step.bad ? theme.del : theme.muted)
                                .frame(width: 18)
                            Text(step.text)
                                .font(step.group == .run || step.group == .test ? .lantern(.mono) : .lantern(.callout))
                                .foregroundStyle(step.bad ? theme.del : theme.ink)
                                .lineLimit(3)
                            Spacer(minLength: 4)
                            if step.running {
                                ProgressView().controlSize(.mini)
                            } else if step.added + step.removed > 0 {
                                HStack(spacing: 4) {
                                    Text("+\(step.added)").foregroundStyle(theme.add)
                                    Text("−\(step.removed)").foregroundStyle(theme.del)
                                }
                                .font(.lantern(.caption).monospacedDigit())
                            }
                        }
                        .listRowBackground(theme.surface)
                    case let .note(_, text):
                        MarkdownView(text: text, font: .lantern(.callout))
                            .padding(.vertical, 4)
                            .listRowBackground(theme.ground)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.ground)
            .navigationTitle(activityLine(row.chips).text)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func icon(_ group: ActivityGroup) -> String {
        switch group {
        case .read: "doc.text"
        case .search: "magnifyingglass"
        case .edit: "pencil"
        case .run: "terminal"
        case .test: "checkmark.seal"
        case .other: "wrench.and.screwdriver"
        }
    }
}
