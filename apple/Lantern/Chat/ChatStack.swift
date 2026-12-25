import LanternStore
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
    /// The Threads page is open, with this thread on top of it.
    @State private var page: Bool
    @State private var pagePath: [String] = []
    /// What to do once the page has closed: the app shows one thing over the chats at a time.
    @State private var afterPage: (() -> Void)?
    @Namespace private var zoom
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(root: String, threads: [String], startNew: @escaping (String?) -> Void, switchTo: @escaping (String) -> Void) {
        self.root = root
        self.startNew = startNew
        self.switchTo = switchTo
        _path = State(initialValue: threads)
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
        #if DEBUG
            // `-at threads-five-tap`: opens the page after a moment as a tap would, then a thread on it, and goes back, so the moves can be filmed.
            .task {
                guard Fixture.at?.hasPrefix("threads-five") == true, Fixture.at?.hasSuffix("-tap") == true else { return }
                // A cancelled wait stops here, or the page would open and close at once.
                guard (try? await Task.sleep(for: .seconds(2))) != nil else { return }
                page = true
                guard (try? await Task.sleep(for: .seconds(1.5))) != nil else { return }
                pagePath = model.sync.state.chats.first { $0.lead == root }.map { [$0.slot] } ?? []
                guard (try? await Task.sleep(for: .seconds(1.5))) != nil else { return }
                pagePath = []
                guard (try? await Task.sleep(for: .seconds(1.5))) != nil else { return }
                page = false
            }
        #endif
    }

    private func screen(_ slot: String) -> some View {
        ChatScreen(slot: slot, switchTo: switchTo, openThread: { thread in
            // One level deep: a thread pushed from a thread replaces it rather than piling up.
            path = [thread]
        }, openThreads: { page = true }, threadsZoom: zoom, startNew: startNew)
    }

    private var threadsPage: some View {
        NavigationStack(path: $pagePath) {
            ThreadsPage(slot: root) { thread in
                if UIDevice.current.userInterfaceIdiom == .pad {
                    path = [thread]
                    page = false
                } else {
                    pagePath = [thread]
                }
            }
            .navigationDestination(for: String.self) { thread in
                ChatScreen(slot: thread, switchTo: { picked in leavePage { switchTo(picked) } }, openThread: { pagePath = [$0] },
                           toParent: { page = false }, startNew: { project in leavePage { startNew(project) } })
            }
        }
        .themed()
        .environment(model)
        .modifier(ZoomOutOfButton(id: ThreadsPage.source, namespace: zoom, reduced: Motion.reduced(reduceMotion)))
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
