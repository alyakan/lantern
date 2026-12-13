import LanternView
import SwiftUI

/// What a run of steps did and said, one line each in the order it happened.
struct ActivitySheet: View {
    let row: StepsRow
    let load: (String) async throws -> String
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(row.entries) { entry in
                    switch entry {
                    case let .step(step) where !step.files.isEmpty:
                        NavigationLink(value: step.files[0]) { line(step) }
                            .listRowBackground(theme.surface)
                    case let .step(step):
                        line(step)
                            .listRowBackground(theme.surface)
                    case let .note(_, text):
                        MarkdownView(text: text, font: .lantern(.callout))
                            .padding(.vertical, 4)
                            .listRowBackground(theme.ground)
                    }
                }
            }
            .navigationDestination(for: String.self) { FileDiffView(path: $0, load: load) }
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

    private func line(_ step: StepEntry) -> some View {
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
