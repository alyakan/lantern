import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// What changed: the files, each with how much, and a file's change a tap away. A Mac that lists "changescopes" shows three
/// views, as its own Changes tab does: what the chat changed, everything uncommitted, and the branch's commits. Read-only.
struct ChangesSheet: View {
    let slot: String
    /// A file a link in the chat named: it opens first, listed or not.
    var focus: String?
    /// Closes the panel it stands in (an iPad's Changes panel) instead of dismissing a sheet.
    var close: (() -> Void)? = nil
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var scope: RemoteChangeScope = .chat
    @State private var listed: Listed?
    @State private var asks = 0
    @State private var path: [String] = []

    /// The Mac's list of one view, or why it didn't come.
    struct Listed: Equatable {
        let scope: RemoteChangeScope
        var files: [ChangedFile] = []
        var base: String?
        var problem: String?
    }

    private var canScopes: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.has("changescopes")
    }

    var body: some View {
        let local = changedFiles(model.sync.state.views[slot]?.items ?? [])
        let mine = listed?.scope == scope ? listed : nil
        // The chat's own edits stand in until the Mac's list comes (and are all there is from an older Mac).
        let known: [ChangedFile]? = if let mine, mine.problem == nil { scope == .chat ? inEditOrder(mine.files, local) : mine.files } else { scope == .chat ? local : nil }
        let files = withLinked(known ?? [], focus)
        NavigationStack(path: $path) {
            List {
                if known != nil || focus != nil {
                    if files.isEmpty {
                        Text(emptyScopeWords(scope))
                            .font(.lantern(.callout))
                            .foregroundStyle(theme.muted)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 28)
                            .listRowBackground(Color.clear)
                    } else {
                        Section {
                            ForEach(files) { file in
                                NavigationLink(value: file.path) { ChangedFileRow(file: file) }
                                    .listRowBackground(theme.sheetCard)
                            }
                        } header: {
                            header(files, base: mine?.base)
                        }
                    }
                } else if let why = mine?.problem {
                    ContentUnavailableView {
                        Label("The changes didn't come", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(why)
                    } actions: {
                        Button("Try again") { asks += 1 }
                    }
                    .listRowBackground(Color.clear)
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 28).tint(theme.muted)
                        .listRowBackground(Color.clear)
                }
            }
            .scrollContentBackground(.hidden)
            .contentMargins(.top, 4, for: .scrollContent)
            .safeAreaInset(edge: .top, spacing: 0) {
                if canScopes {
                    Segmented(title: "Show", options: changeScopes.map { ($0.scope, $0.label) }, selection: $scope)
                        .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                }
            }
            .navigationTitle("Changes")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { file in
                FileDiffView(path: file) { try await load($0) }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { if let close { close() } else { dismiss() } }
                }
            }
            .animation(.calm(.smooth(duration: 0.25)), value: files.map(\.path))
        }
        // Asked again when the chat edits something, which changes the other views too.
        .task(id: "\(scope.rawValue):\(local.count):\(local.reduce(0) { $0 + $1.added + $1.removed }):\(asks)") { await fetch() }
        .onAppear {
            if let focus { path = [changedFileOf(local, focus) ?? focus] }
        }
    }

    private func header(_ files: [ChangedFile], base: String?) -> some View {
        let line = [changesLine(files.filter { !$0.linked }), scope == .branch ? base.map { "compared with \($0)" } : nil].compactMap { $0 }.joined(separator: ", ")
        return Text(line)
            .font(.lantern(.footnote).weight(.semibold))
            .foregroundStyle(theme.muted)
            .textCase(nil)
    }

    private func fetch() async {
        guard canScopes else { return }
        let asked = scope
        #if DEBUG
            if Fixture.requested != nil {
                listed = Listed(scope: asked, files: fromMac(Fixture.changes(asked)), base: asked == .branch ? "main" : nil)
                return
            }
        #endif
        do {
            let c = try await model.sync.changes(slot, scope: asked)
            if asked == scope { listed = Listed(scope: asked, files: fromMac(c.files), base: c.base) }
        } catch {
            if asked == scope { listed = Listed(scope: asked, problem: error.localizedDescription) }
        }
    }

    private func load(_ file: String) async throws -> String {
        #if DEBUG
            if Fixture.requested != nil { return Fixture.sampleDiff }
        #endif
        return try await model.sync.diff(slot, path: file, scope: canScopes ? scope : nil)
    }
}

/// A changed file: its name (struck through when it was deleted), its folder, and how much changed.
struct ChangedFileRow: View {
    let file: ChangedFile
    @Environment(\.theme) private var theme

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: file.deleted ? "trash" : file.created ? "doc.badge.plus" : "doc.text")
                .font(.system(size: 17))
                .foregroundStyle(file.deleted ? theme.del : file.created ? theme.add : theme.muted)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name)
                    .font(.lantern(.body).weight(.medium))
                    .foregroundStyle(theme.ink)
                    .strikethrough(file.deleted, color: theme.muted)
                    .lineLimit(1)
                if !file.folder.isEmpty {
                    Text(file.folder).font(.lantern(.caption)).foregroundStyle(theme.muted).lineLimit(1).truncationMode(.head)
                }
            }
            Spacer(minLength: 8)
            if file.linked {
                Text("Not changed here").font(.lantern(.caption)).foregroundStyle(theme.faint)
            } else {
                HStack(spacing: 6) {
                    if file.added > 0 { Text("+\(file.added)").foregroundStyle(theme.add) }
                    if file.removed > 0 { Text("−\(file.removed)").foregroundStyle(theme.del) }
                }
                .font(.lantern(.footnote).monospacedDigit().weight(.semibold))
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        .accessibilityValue(file.linked ? "Not changed here" : "\(file.added) added, \(file.removed) removed\(file.created ? ", new" : "")\(file.deleted ? ", deleted" : "")")
    }
}
