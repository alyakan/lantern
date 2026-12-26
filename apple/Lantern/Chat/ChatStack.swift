import LanternStore
import LanternView
import SwiftUI

/// The chat that was opened, with a thread pushed on top of the chat that started it (see `threadStack`): a thread slides in
/// like any page, and Back (or the edge swipe) slides back to its chat instead of leaving for the chat list.
///
/// The chat's Threads page grows out of the button in its bar. It opens over the chat, not on its stack: on a phone this stack
/// lives inside Home's, where a page can't find the button it grows from and closing it closes the chat as well. On a phone a
/// thread picked there slides in over the page, and Back goes to the page; on an iPad the page closes and the thread opens under it.
struct ChatStack: View {
    /// The chat at the bottom of the stack.
    let root: String
    /// Opens another chat in this one's place (the inbox in the bar picks one).
    let switchTo: (String) -> Void
    /// Opens New chat in a project.
    let startNew: (String?) -> Void
    @State private var path: [String]
    /// The Threads page is open.
    @State private var page: Bool
    /// Whose Threads page it is: the root chat's, or that of a chat opened over it.
    @State private var pageOf: String
    @State private var pagePath: [Stop] = []
    /// What to do once the page has closed: the app shows one thing over the chats at a time.
    @State private var afterPage: (() -> Void)?
    @Namespace private var zoom
    @Environment(AppModel.self) private var model
    @Environment(PushCenter.self) private var push
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// What opens on top of the Threads page.
    private enum Stop: Hashable {
        case chat(String)
        case threads(String)
    }

    init(root: String, threads: [String], startNew: @escaping (String?) -> Void, switchTo: @escaping (String) -> Void) {
        self.root = root
        self.startNew = startNew
        self.switchTo = switchTo
        _path = State(initialValue: threads)
        _pageOf = State(initialValue: root)
        #if DEBUG
            _page = State(initialValue: threads.isEmpty && Fixture.opensThreads)
        #else
            _page = State(initialValue: false)
        #endif
    }

    var body: some View {
        NavigationStack(path: $path) {
            screen(root)
                .navigationDestination(for: String.self) { screen($0) }
        }
        .modifier(GrownOutOfBar(shown: $page, closed: pageClosed) { threadsPage })
        // A tapped notification shows its chat: this one may be it, under the page or under a thread.
        .onChange(of: push.opening) {
            guard let opening = push.opening else { return }
            page = false
            if let threads = stackShowing(opening, root: root, chats: model.sync.state.chats), threads != path { path = threads }
        }
        #if DEBUG
            // `-at threads-five-tap`: opens the page after a moment as a tap would, then a thread on it, and goes back, so the moves can be filmed.
            .task {
                guard Fixture.at?.hasPrefix("threads-five") == true, Fixture.at?.hasSuffix("-tap") == true else { return }
                // A cancelled wait stops here, or the page would open and close at once.
                guard (try? await Task.sleep(for: .seconds(2))) != nil else { return }
                page = true
                guard (try? await Task.sleep(for: .seconds(1.5))) != nil else { return }
                // `threads-five-other-tap`: a chat beside the coordinator, that chat's own Threads page, a thread there, and back to its chat.
                let other = "d"
                let walk: [() -> Void] = Fixture.at == "threads-five-other-tap"
                    ? [{ pick(other) }, { pagePath.append(.threads(other)) }, { pagePath.append(.chat("o1")) }, { toParent(of: "o1") }]
                    : [{ pick("w1") }]
                for step in walk {
                    step()
                    guard (try? await Task.sleep(for: .seconds(1.5))) != nil else { return }
                }
                pagePath = []
                guard (try? await Task.sleep(for: .seconds(1.5))) != nil else { return }
                page = false
            }
        #endif
    }

    private func screen(_ slot: String) -> some View {
        ChatScreen(slot: slot, switchTo: switchTo, openThread: { path = under(slot) + [$0] },
                   openThreads: { pageOf = slot; page = true }, threadsZoom: zoom, startNew: startNew)
    }

    /// What stays under a thread opened from `slot`: nothing for the root chat's, that chat for one beside it. A thread opened from
    /// a thread replaces it rather than piling up.
    private func under(_ slot: String) -> [String] {
        slot == root || lead(slot) != nil ? [] : [slot]
    }

    private func lead(_ slot: String) -> String? {
        model.sync.state.chats.first { $0.slot == slot }?.lead
    }

    // MARK: The Threads page

    private var threadsPage: some View {
        NavigationStack(path: $pagePath) {
            ThreadsPage(slot: pageOf, pick: pick)
            .navigationDestination(for: Stop.self) { stop in
                switch stop {
                case let .chat(slot):
                    ChatScreen(slot: slot, switchTo: { picked in leavePage { switchTo(picked) } }, openThread: { thread in
                        if lead(slot) != nil { _ = pagePath.popLast() }
                        pagePath.append(.chat(thread))
                    }, openThreads: { pagePath.append(.threads(slot)) }, toParent: { toParent(of: slot) },
                    startNew: { project in leavePage { startNew(project) } })
                case let .threads(slot):
                    // The page of a chat that was opened from the page.
                    ThreadsPage(slot: slot, pushed: true) { pagePath.append(.chat($0)) }
                }
            }
        }
        .themed()
        .environment(model)
        .modifier(ZoomOutOfButton(id: ThreadsPage.source(pageOf), namespace: zoom, reduced: Motion.reduced(reduceMotion)))
    }

    private func pick(_ thread: String) {
        if UIDevice.current.userInterfaceIdiom == .pad {
            path = under(pageOf) + [thread]
            page = false
        } else {
            pagePath = [.chat(thread)]
        }
    }

    /// From a thread on the page to the chat that started it: the one under the page, or one further down on it.
    private func toParent(of thread: String) {
        let parent = lead(thread)
        if parent == nil || parent == pageOf {
            page = false
        } else if let parent, let at = pagePath.lastIndex(of: .chat(parent)) {
            pagePath.removeSubrange((at + 1)...)
        } else {
            _ = pagePath.popLast()
        }
    }

    private func leavePage(_ then: @escaping () -> Void) {
        afterPage = then
        page = false
    }

    private func pageClosed() {
        pagePath = []
        afterPage?()
        afterPage = nil
    }
}
