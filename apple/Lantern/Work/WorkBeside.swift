import LanternStore
import LanternView
import SwiftUI

/// What an iPad's Work list shares with the page beside it: which piece is picked, and what became of the steps asked for.
struct WorkBeside {
    let picked: Binding<String?>
    let steps: WorkSteps
}

extension EnvironmentValues {
    /// The piece of work shown beside the list, whose row is marked.
    @Entry var workPicked: String?
    /// This chat is kept under Work's page on an iPad: the bar over both is not its to fill.
    @Entry var underWork = false
}

/// The page beside an iPad's Work list: the piece that is picked, or the first that is your move until one is.
struct WorkBesidePage: View {
    let picked: String?
    let steps: WorkSteps
    let openChat: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            if let work = model.sync.state.work, let key = workShown(workBoard(work, only: nil), picked: picked) {
                WorkDetailsSheet(key: key, steps: steps, openChat: openChat, beside: true)
                    .environment(\.onPage, true)
                    .id(key)
                    .transition(.opacity)
            } else {
                Color.clear
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.pageOfCards.ignoresSafeArea())
        .animation(.calm(.smooth(duration: 0.2)), value: picked)
    }
}
