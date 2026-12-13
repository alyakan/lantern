import LanternView
import SwiftUI

/// The files to show the change of, and the one to open first.
struct DiffRequest: Identifiable {
    let files: [String]
    var first: String?
    var id: String { (first ?? "") + "|" + files.joined(separator: "|") }
}

/// What a chat changed in its files: the list, and a file's change line by line. One file opens straight to its change.
struct DiffSheet: View {
    let request: DiffRequest
    let load: (String) async throws -> String
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if request.files.count == 1, let only = request.files.first {
                    FileDiffView(path: only, load: load)
                } else {
                    List(request.files, id: \.self) { file in
                        NavigationLink(value: file) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(name(file)).font(.lantern(.body).weight(.medium)).foregroundStyle(theme.ink)
                                Text(folder(file)).font(.lantern(.caption)).foregroundStyle(theme.muted).lineLimit(1).truncationMode(.head)
                            }
                        }
                        .listRowBackground(theme.sheetCard)
                    }
                    .scrollContentBackground(.hidden)
                    .navigationTitle(request.files.count == 1 ? "1 file" : "\(request.files.count) files")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { FileDiffView(path: $0, load: load) }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .onAppear {
            if request.files.count > 1, let first = request.first { path = [first] }
        }
    }
}

private func name(_ path: String) -> String { path.split(separator: "/").last.map(String.init) ?? path }
private func folder(_ path: String) -> String { path.split(separator: "/").dropLast().joined(separator: "/") }

/// One file's change, as rows with the old and new line numbers, the added and removed lines tinted, as wide as the screen.
struct FileDiffView: View {
    let path: String
    let load: (String) async throws -> String
    @Environment(\.theme) private var theme
    @State private var rows: [DiffRow]?
    @State private var problem: String?

    var body: some View {
        Group {
            if let rows {
                if rows.isEmpty {
                    ContentUnavailableView("No change", systemImage: "doc", description: Text("Nothing in this file differs from before."))
                } else {
                    // As GitHub shows a change on a phone: as wide as the screen, a long line wrapping under itself.
                    ScrollView(.vertical) {
                        let digits = gutterDigits(rows)
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                                DiffLine(row: row, digits: digits)
                            }
                        }
                        .padding(.vertical, 8)
                    }
                }
            } else if let problem {
                ContentUnavailableView {
                    Label("Couldn't load the change", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(problem)
                } actions: {
                    Button("Try again") { Task { await fetch() } }
                }
            } else {
                ProgressView().tint(theme.muted)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle(name(path))
        .navigationBarTitleDisplayMode(.inline)
        .task { await fetch() }
    }

    private func fetch() async {
        problem = nil
        do {
            rows = dedentRows(parseUnifiedDiff(try await load(path)))
        } catch {
            problem = error.localizedDescription
        }
    }
}

private struct DiffLine: View {
    let row: DiffRow
    /// How many digits the number columns hold, so the gutter is no wider than the file's longest line number.
    let digits: Int
    @Environment(\.theme) private var theme

    var body: some View {
        switch row.kind {
        case .gap:
            // As GitHub says it: how many unchanged lines sit between the two changes.
            Text(gapWords(row))
                .font(.lantern(.caption))
                .foregroundStyle(theme.muted)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(theme.surface)
        case .note:
            Text(row.text)
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
                .padding(12)
        default:
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                number(row.oldNo)
                number(row.newNo)
                Text(row.kind == .add ? "+" : row.kind == .del ? "−" : " ")
                    .foregroundStyle(row.kind == .add ? theme.add : theme.del)
                    .frame(width: 12)
                // A long line wraps within the screen, under itself, as GitHub does.
                Text(row.text.isEmpty ? " " : row.text)
                    .foregroundStyle(theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.trailing, 10)
            }
            .font(.system(size: 13, design: .monospaced))
            .padding(.leading, 6)
            .padding(.vertical, 1.5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(tint)
        }
    }

    private var tint: Color {
        switch row.kind {
        case .add: theme.add.opacity(0.14)
        case .del: theme.del.opacity(0.14)
        default: .clear
        }
    }

    private func number(_ n: Int?) -> some View {
        Text(n.map(String.init) ?? "")
            .font(.system(size: 10, design: .monospaced))
            .foregroundStyle(theme.faint)
            .lineLimit(1)
            .fixedSize()
            .frame(width: CGFloat(digits) * 6.6, alignment: .trailing)
            .padding(.trailing, 5)
    }
}
