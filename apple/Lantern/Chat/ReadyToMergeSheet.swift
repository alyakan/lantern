import LanternProtocol
import LanternStore
import LanternView
import SwiftUI
import UIKit

/// A thread's branch, ready to merge: what changed, how its tests went, the pictures it made, what the coordinator's reviewer said.
/// Merge to main (the Mac merges it as its own button does, and asks "merge anyway?" over tests that are running or failed, as it does),
/// Send back… (a note to
/// the thread), or Later. After a merge it offers to remove the thread's worktree, branch and build folders, and says what that frees.
struct ReadyToMergeSheet: View {
    let slot: String
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var story: RemoteThreadStory?
    @State private var pictures: [String: UIImage] = [:]
    @State private var merging = false
    /// The question to put before merging over tests that are running or failed, and the proposal it is about.
    @State private var confirming: (kind: MergeConfirm, token: String)?
    @State private var sendingBack = false
    @State private var note = ""
    @State private var problem: String?
    @State private var tidying = false
    @State private var tidied = false
    /// The thread the sheet showed is gone from the Mac (another may have its slot): there is nothing left to tidy.
    @State private var gone = false
    @State private var shown: ThreadStoryHeader.PictureRequest?

    var body: some View {
        NavigationStack {
            ScrollView {
                if let story, let sheet = mergeSheetOf(story) {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(story.name).font(.lantern(.heading)).foregroundStyle(theme.ink)
                        if !sheet.summary.isEmpty { Text(sheet.summary).font(.lantern(.callout)).foregroundStyle(theme.ink2) }
                        section("What changed") { changes(sheet) }
                        if !sheet.tests.isEmpty || sheet.ownTests != nil { section("Tests") { tests(sheet) } }
                        if !sheet.pictures.isEmpty { section("Proof") { proof(sheet.pictures) } }
                        if let verdict = sheet.verdict { section("The reviewer") { Text(verdict).font(.lantern(.callout)).foregroundStyle(theme.ink) } }
                        if let problem { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.lantern(.footnote)).foregroundStyle(theme.del) }
                    }
                    .padding(16)
                } else {
                    ProgressView().padding(40).frame(maxWidth: .infinity)
                }
            }
            .background(theme.surface)
            // The buttons stay in view however long the sheet's story is, and at the half-height sheet too. A system bar: what
            // scrolls under it is softened by the scroll edge effect and lifted clear of it at the end, never sliced by a flat panel.
            .safeAreaBar(edge: .bottom) {
                if let story, let sheet = mergeSheetOf(story) {
                    actions(sheet).padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 8)
                        .background { BarBackdrop(ground: theme.surface) }
                }
            }
            .navigationTitle("Ready to merge")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        // At the largest text its three buttons would fill half a screen.
        .halfOrFullSheet(full: textSize.isAccessibilitySize)
        .task {
            await reload()
            #if DEBUG
                // `-at thread-merge-failed`: the question the phone puts over a failed run, shown without a tap.
                if Fixture.at == "thread-merge-failed", let s = story.flatMap(mergeSheetOf), let kind = s.confirm { confirming = (kind, s.token) }
            #endif
        }
        .sheet(isPresented: $sendingBack) { sendBack.themed().presentationDetents([.medium]) }
        .sheet(item: $shown) { request in PictureSheet(request: request).themed() }
        .alert(confirming?.kind.title ?? "", isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }), presenting: confirming) { ask in
            Button("Go back", role: .cancel) {}
            Button("Merge anyway", role: .destructive) { merge(token: ask.token, confirmed: true) }
        } message: { _ in
            Text("Only merge over this if you know why.")
        }
    }

    /// Whether the Mac checks a merge sent from here (a fixture has no Mac, so it says yes).
    private var mergeAllowed: Bool {
        #if DEBUG
            if Fixture.requested != nil { return true }
        #endif
        return model.sync.hasMergeConfirm
    }

    private func reload() async {
        if let fresh = try? await loadStory(model, slot) { story = fresh }
    }

    private func section(_ title: String, @ViewBuilder _ body: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(theme.ink2).accessibilityAddTraits(.isHeader)
            body()
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.sheetCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func changes(_ sheet: MergeSheet) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("\(sheet.changes) · into \(sheet.into)").font(.system(size: 13, weight: .medium).monospacedDigit()).foregroundStyle(theme.ink)
            ForEach(sheet.files) { file in
                HStack(spacing: 8) {
                    Text(file.path).font(.system(size: 12, design: .monospaced)).foregroundStyle(theme.ink2).lineLimit(1).truncationMode(.head)
                    Spacer(minLength: 6)
                    Text("+\(file.added)").foregroundStyle(theme.add)
                    Text("−\(file.removed)").foregroundStyle(theme.del)
                }
                .font(.system(size: 12).monospacedDigit())
            }
            if sheet.moreFiles > 0 { Text("and \(sheet.moreFiles) more").font(.system(size: 12)).foregroundStyle(theme.muted) }
            if let loose = sheet.loose { Text(loose).font(.system(size: 12)).foregroundStyle(theme.muted) }
        }
    }

    private func tests(_ sheet: MergeSheet) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array((sheet.tests + [sheet.ownTests].compactMap { $0 }).enumerated()), id: \.offset) { _, t in
                HStack(spacing: 6) {
                    Image(systemName: t.failed ? "xmark.circle.fill" : "checkmark.circle.fill").foregroundStyle(t.failed ? theme.del : theme.done)
                    Text(t.text).foregroundStyle(t.failed ? theme.del : theme.ink)
                }
                .font(.system(size: 13).monospacedDigit())
            }
        }
    }

    private func proof(_ ids: [String]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(ids, id: \.self) { id in
                    Button { shown = ThreadStoryHeader.PictureRequest(slot: slot, story: story, row: ids, tapped: id, have: pictures) } label: {
                        Group {
                            if let image = pictures[id] { Image(uiImage: image).resizable().scaledToFill() } else { Rectangle().fill(theme.surface) }
                        }
                        .frame(width: 96, height: 96)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("A picture the thread made")
                    .task(id: id) { if pictures[id] == nil, let image = await loadPicture(model, slot, id) { pictures[id] = image } }
                }
            }
        }
    }

    @ViewBuilder
    private func actions(_ sheet: MergeSheet) -> some View {
        switch sheet.state {
        case .open:
            VStack(spacing: 10) {
                // Only a Mac that checks the merge (the proposal it is for, "merge anyway?") is asked to merge from here.
                if mergeAllowed {
                    Button {
                        mergeTapped(sheet.token)
                    } label: {
                        Text(merging ? "Merging…" : "Merge to main")
                            .font(.lantern(.body).weight(.semibold))
                            .foregroundStyle(theme.onAccent)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 16).padding(.vertical, 8)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(theme.accent, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(merging)
                } else {
                    Text("Update Lantern on your Mac to merge from here.").font(.lantern(.footnote)).foregroundStyle(theme.ink2).frame(maxWidth: .infinity, alignment: .leading)
                }
                pair {
                    secondary("Send back…") { sendingBack = true }
                    secondary("Later") { dismiss() }
                }
            }
        case .merged:
            VStack(alignment: .leading, spacing: 10) {
                Label("Merged into \(sheet.into).", systemImage: "checkmark.circle.fill").font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.done)
                if tidied {
                    Text("Tidied up: the thread is closed and its worktree and branch are gone.").font(.lantern(.footnote)).foregroundStyle(theme.ink2)
                } else if gone {
                    Text("There is nothing to tidy up: the thread this was for is gone.").font(.lantern(.footnote)).foregroundStyle(theme.ink2)
                } else {
                    if let tidy = sheet.tidy { Text(tidy).font(.lantern(.footnote)).foregroundStyle(theme.ink2) }
                    pair {
                        secondary(tidying ? "Tidying up…" : "Tidy up") { tidyUp() }.disabled(tidying)
                        secondary("Keep it") { dismiss() }
                    }
                }
            }
        case .declined:
            Text("You said not yet; the coordinator was told.").font(.lantern(.footnote)).foregroundStyle(theme.ink2)
        }
    }

    /// Two buttons side by side, one under the other at the sizes where their words would be cut.
    private func pair(@ViewBuilder _ buttons: () -> some View) -> some View {
        let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return layout { buttons() }
    }

    private func secondary(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.lantern(.callout).weight(.medium)).foregroundStyle(theme.ink)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14).padding(.vertical, 6)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(theme.raised, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private var sendBack: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text("It goes to the thread as a message, and the thread carries on from it.").font(.lantern(.footnote)).foregroundStyle(theme.ink2)
                TextField("What should it change?", text: $note, axis: .vertical)
                    .lineLimit(3 ... 8)
                    .padding(12)
                    .background(theme.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                Spacer()
            }
            .padding(16)
            .background(theme.surface)
            .navigationTitle("Send back")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { sendingBack = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") {
                        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !text.isEmpty else { return }
                        note = ""
                        sendingBack = false
                        #if DEBUG
                            if Fixture.requested != nil { dismiss(); return }
                        #endif
                        Task {
                            await model.sync.send(slot, text)
                            dismiss()
                        }
                    }
                    .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    /// Merge was pressed on the proposal `token` names. The tests are looked at again first, as the Mac's button does (a thread may
    /// have fixed the branch since the sheet was drawn), and if they are running or failed the user is asked once more; a proposal
    /// that changed meanwhile is shown as it is now, and not merged.
    private func mergeTapped(_ token: String) {
        problem = nil
        merging = true
        Task {
            defer { merging = false }
            #if DEBUG
                if Fixture.requested != nil { confirming = story.flatMap(mergeSheetOf).flatMap { s in s.confirm.map { ($0, s.token) } }; return }
            #endif
            guard let fresh = try? await loadStory(model, slot) else {
                problem = "The Mac didn't answer. Try again."
                return
            }
            story = fresh
            guard let now = mergeSheetOf(fresh), now.state == .open else {
                problem = "It changed before it could be merged. The coordinator can propose it again."
                return
            }
            guard now.token == token else {
                problem = "It changed while you looked. Check what it is now, then merge."
                return
            }
            if let kind = now.confirm {
                confirming = (kind, token)
            } else {
                await approve(token: token, confirmed: false)
            }
        }
    }

    /// Asks the Mac to merge the proposal `token` names, after the user said yes to any question over the tests.
    private func merge(token: String, confirmed: Bool) {
        problem = nil
        merging = true
        Task {
            defer { merging = false }
            #if DEBUG
                if Fixture.requested != nil { return }
            #endif
            await approve(token: token, confirmed: confirmed)
        }
    }

    /// Sends the merge, then looks until the Mac says it did (or the proposal went).
    private func approve(token: String, confirmed: Bool) async {
        do {
            try await model.sync.approveThreadMerge(slot, token: token, confirmed: confirmed)
            for _ in 0 ..< 20 {
                await reload()
                if story?.merge?.state != "open" { break }
                try? await Task.sleep(for: .milliseconds(700))
            }
            if story?.merge == nil { problem = "It changed before it could be merged. The coordinator can propose it again." }
        } catch {
            problem = error.localizedDescription
            await reload()
        }
    }

    /// Closes the merged thread, removing its worktree and branch, but only when nothing would be lost, and only while it is still
    /// the one the sheet shows: looked at again first, and the Mac checks it once more.
    private func tidyUp() {
        guard let shown = story else { return }
        problem = nil
        tidying = true
        Task {
            defer { tidying = false }
            #if DEBUG
                if Fixture.requested != nil { return }
            #endif
            do {
                guard try await tidiesSameThread(shown, loadStory(model, slot)) else {
                    gone = true
                    return
                }
                let check = try await model.sync.closeCheck(slot, thread: shown.thread)
                if check.agents.contains(where: { $0.uncommitted > 0 || $0.unmergedCommits > 0 }) {
                    problem = "It still has work that isn't merged. Close it from your Mac to choose what to keep."
                    return
                }
                try await model.sync.close(slot, thread: shown.thread, agreed: agreedOf(check))
                tidied = true
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}
