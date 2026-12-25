import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// Work web Claude sent from claude.ai, waiting for a Run as its card on the Mac does: what it is about and where it runs, its
/// message (all of it on a tap), then Run (in its project, or one picked here when it has none) or Decline. Nothing runs until
/// Run is tapped; the card goes once the Mac says it was answered.
struct WebCardView: View {
    let card: RemoteWebCard
    let now: Int
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var open = false
    @State private var busy = false
    @State private var problem: String?
    @State private var projects: [RemoteProject]?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: card.answer ? "arrowshape.turn.up.left.fill" : "sparkles")
                    .font(.system(size: 12, weight: .semibold))
                Text(webCardKind(card))
                    .font(.lantern(.caption).weight(.bold))
                    .textCase(.uppercase)
                    .tracking(0.5)
                Spacer(minLength: 4)
                Text(ago(card.at, now: now))
                    .font(.lantern(.caption))
                    .foregroundStyle(theme.muted)
            }
            .foregroundStyle(theme.accentInk)

            VStack(alignment: .leading, spacing: 3) {
                Text(card.title)
                    .font(.lantern(.body).weight(.semibold))
                    .foregroundStyle(theme.ink)
                Text(webCardWhere(card))
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
            }

            Button {
                withAnimation(.calm(.smooth(duration: 0.3))) { open.toggle() }
            } label: {
                Text(card.message)
                    .font(.lantern(.callout))
                    .foregroundStyle(theme.ink2)
                    .lineLimit(open ? nil : 4)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(theme.ground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Shows less of the message" : "Shows all of the message")

            if let problem {
                Text(problem)
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.del)
                    .accessibilityAddTraits(.isStaticText)
            }

            HStack(spacing: 10) {
                Button { decide(false) } label: {
                    Text("Decline").frame(maxWidth: .infinity)
                }
                .buttonStyle(.glass)
                run
            }
            .font(.lantern(.callout).weight(.semibold))
            .controlSize(.large)
            .disabled(busy)
        }
        .padding(14)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 1))
        .task {
            guard webCardNeedsProject(card), projects == nil else { return }
            await loadProjects()
        }
    }

    /// Run, or (for work with no project) a menu of the projects to run it in.
    @ViewBuilder private var run: some View {
        if webCardNeedsProject(card) {
            Menu {
                if let projects {
                    if projects.isEmpty {
                        Text("Your Mac has no projects to start a chat in.")
                    }
                    ForEach(projects, id: \.id) { p in
                        Button(p.name) { decide(true, project: p.id) }
                    }
                } else {
                    Text("Looking at your projects…")
                }
            } label: {
                runLabel("Run in…")
            }
            .buttonStyle(.glassProminent)
            .tint(theme.accent)
        } else {
            Button { decide(true) } label: { runLabel("Run") }
                .buttonStyle(.glassProminent)
                .tint(theme.accent)
        }
    }

    private func runLabel(_ text: String) -> some View {
        HStack(spacing: 6) {
            if busy { ProgressView().controlSize(.small).tint(theme.onAccent) }
            Text(text)
        }
        .foregroundStyle(theme.onAccent)
        .frame(maxWidth: .infinity)
    }

    private func decide(_ run: Bool, project: String? = nil) {
        busy = true
        problem = nil
        Task {
            #if DEBUG
                if Fixture.requested != nil {
                    busy = false
                    return
                }
            #endif
            do {
                try await model.sync.webRun(card.id, run: run, project: project)
            } catch {
                problem = error.localizedDescription
            }
            busy = false
        }
    }

    private func loadProjects() async {
        #if DEBUG
            if Fixture.requested != nil {
                projects = Fixture.projects
                return
            }
        #endif
        do {
            projects = try await model.sync.projects().sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        } catch {
            problem = error.localizedDescription
        }
    }
}
