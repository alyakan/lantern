import LanternStore
import LanternView
import SwiftUI

/// The chat's files: found by name, read with their line numbers, and lines of one picked to go in the message as code (the file
/// and its lines named over it, so Claude knows where it is from).
struct FilesSheet: View {
    let slot: String
    /// The picked lines, as the fenced block they are sent as.
    let quote: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    /// What it opens with (a fixture's search and file).
    var startQuery = ""
    var startPath: [String] = []
    var startPicked: ClosedRange<Int>?
    @State private var query = ""
    @State private var found: [String]?
    @State private var problem: String?
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let found {
                    if found.isEmpty {
                        ContentUnavailableView.search(text: query)
                            .listRowBackground(Color.clear)
                    } else {
                        ForEach(found, id: \.self) { file in
                            NavigationLink(value: file) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(file.split(separator: "/").last.map(String.init) ?? file)
                                        .font(.lantern(.body).weight(.medium)).foregroundStyle(theme.ink)
                                    Text(file).font(.lantern(.caption)).foregroundStyle(theme.muted).lineLimit(1).truncationMode(.head)
                                }
                            }
                            .listRowBackground(theme.surface)
                        }
                    }
                } else if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle").font(.lantern(.callout)).foregroundStyle(theme.del)
                        .listRowBackground(Color.clear)
                } else if query.isEmpty {
                    Text("Type part of a file's name or path.")
                        .font(.lantern(.callout)).foregroundStyle(theme.muted)
                        .frame(maxWidth: .infinity).padding(.vertical, 28)
                        .listRowBackground(Color.clear)
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 28).tint(theme.muted)
                        .listRowBackground(Color.clear)
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.ground)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a file")
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Files")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { file in
                FileReadView(path: file, read: { try await read(file) }, picked: startPath.last == file ? startPicked : nil) { code in
                    quote(code)
                    dismiss()
                }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .task(id: query) { await find() }
        .onAppear {
            query = startQuery
            path = startPath
        }
    }

    private func find() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        problem = nil
        guard !q.isEmpty else {
            found = nil
            return
        }
        // Asked once typing pauses.
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        found = nil
        #if DEBUG
            if Fixture.requested != nil {
                found = Fixture.fileList.filter { $0.localizedCaseInsensitiveContains(q) }
                return
            }
        #endif
        do {
            let list = try await model.sync.fileFind(slot, q)
            if !Task.isCancelled { found = list }
        } catch {
            if !Task.isCancelled { problem = error.localizedDescription }
        }
    }

    private func read(_ file: String) async throws -> String {
        #if DEBUG
            if Fixture.requested != nil { return Fixture.fileText }
        #endif
        return try await model.sync.fileRead(slot, file)
    }
}

/// A file with its line numbers. A tap picks a line, a second tap the last line of a run; Add to message sends them along.
struct FileReadView: View {
    let path: String
    let read: () async throws -> String
    /// The lines picked when it opens.
    var picked: ClosedRange<Int>?
    let quote: (String) -> Void
    @Environment(\.theme) private var theme
    @State private var text: String?
    @State private var problem: String?
    @State private var first: Int?
    @State private var last: Int?
    @State private var width: CGFloat = 0

    var body: some View {
        Group {
            if let text {
                lines(text)
            } else if let problem {
                ContentUnavailableView {
                    Label("Couldn't read the file", systemImage: "exclamationmark.triangle")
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
        .background(theme.ground)
        .navigationTitle(path.split(separator: "/").last.map(String.init) ?? path)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom, spacing: 0) { bar }
        .task { await fetch() }
        .onAppear {
            if let picked {
                first = picked.lowerBound
                last = picked.upperBound
            }
        }
    }

    private var range: ClosedRange<Int>? {
        guard let first else { return nil }
        let end = last ?? first
        return min(first, end) ... max(first, end)
    }

    private func lines(_ text: String) -> some View {
        let all = text.split(separator: "\n", omittingEmptySubsequences: false)
        let gutter = CGFloat(String(all.count).count) * 9 + 18
        return ScrollView([.vertical, .horizontal]) {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(Array(all.enumerated()), id: \.offset) { i, line in
                    let n = i + 1
                    let on = range?.contains(n) == true
                    HStack(spacing: 0) {
                        Text("\(n)")
                            .foregroundStyle(on ? theme.accentInk : theme.faint)
                            .frame(width: gutter, alignment: .trailing)
                            .padding(.trailing, 12)
                        Text(line.isEmpty ? " " : String(line))
                            .foregroundStyle(theme.ink)
                            .fixedSize()
                            .padding(.trailing, 16)
                    }
                    .font(.lantern(.mono))
                    .padding(.vertical, 1)
                    .frame(minWidth: width, alignment: .leading)
                    .background(on ? theme.accentSoft : .clear)
                    .contentShape(Rectangle())
                    .onTapGesture { pick(n) }
                }
            }
            .padding(.vertical, 8)
        }
        .defaultScrollAnchor(.topLeading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .sensoryFeedback(.selection, trigger: range)
    }

    @ViewBuilder private var bar: some View {
        if let range, let text {
            HStack(spacing: 12) {
                Text(range.count == 1 ? "Line \(range.lowerBound)" : "Lines \(range.lowerBound)–\(range.upperBound)")
                    .font(.lantern(.callout).weight(.semibold))
                    .foregroundStyle(theme.ink)
                Button("Clear") { withAnimation(.smooth(duration: 0.2)) { first = nil; last = nil } }
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.muted)
                Spacer()
                Button {
                    quote(fenced(linesOf(text, range.lowerBound, range.upperBound), lang: langOfPath(path), from: CodeFrom(path: path, start: range.lowerBound, end: range.upperBound)))
                } label: {
                    Text("Add to message")
                        .font(.lantern(.callout).weight(.semibold))
                        .foregroundStyle(theme.onAccent)
                        .padding(.horizontal, 16)
                        .frame(height: 40)
                        .background(theme.accent, in: Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        } else if text != nil {
            Text("Tap a line, then the last line, to add them to your message.")
                .font(.lantern(.footnote))
                .foregroundStyle(theme.muted)
                .padding(.bottom, 10)
        }
    }

    /// The first tap picks a line; the next one ends the run there; a tap after that starts again.
    private func pick(_ n: Int) {
        withAnimation(.smooth(duration: 0.2)) {
            if first == nil || last != nil {
                first = n
                last = nil
            } else if n == first {
                first = nil
            } else {
                last = n
            }
        }
    }

    private func fetch() async {
        problem = nil
        do { text = try await read() } catch { problem = error.localizedDescription }
    }
}
