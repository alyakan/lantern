import LanternLive
import LanternProtocol
import LanternStore
import LanternView
import SwiftUI

/// A project's row that opens its release: what would ship, or what is running. Shown on a Mac that can ship from a phone.
struct ShipRow: View {
    let name: String
    let open: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "shippingbox.fill")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(theme.accentInk)
                    .frame(width: 24)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Ship")
                        .font(.lantern(.body).weight(.semibold))
                        .foregroundStyle(theme.ink)
                    Text("See what would go out, and start the release.")
                        .font(.lantern(.footnote))
                        .foregroundStyle(theme.muted)
                        .lineLimit(2)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(theme.faint)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ship \(name)")
    }
}

/// The Ship screen: the release as one card. A phone can start a ship or a publish, each behind a confirm that names the exact steps,
/// and stop a run. Installing, rolling back and trusting a recipe are the Mac's.
struct ShipSheet: View {
    let target: ShipTarget
    @Environment(AppModel.self) private var app
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var ship: ShipModel?
    @State private var confirming: RemoteShipOffer?
    /// A publish link opens its confirm once, when the card has the offer.
    @State private var linkHandled = false

    var body: some View {
        NavigationStack {
            Group {
                if let ship {
                    content(ship)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(theme.ground)
            .navigationTitle(target.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .tint(theme.ink)
        }
        .task {
            let made = ShipModel(folder: target.folder, name: target.name, model: app)
            ship = made
            await made.follow()
        }
        .sheet(item: $confirming) { offer in
            if let ship {
                ShipConfirm(offer: offer, project: target.name, starting: ship.starting) {
                    if await ship.start(offer) { confirming = nil }
                } cancel: {
                    confirming = nil
                }
                .themed()
                .environment(app)
                .halfOrFullSheet()
            }
        }
    }

    @ViewBuilder private func content(_ ship: ShipModel) -> some View {
        if let card = ship.card {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header(card)
                    if let run = card.run { runCard(run, ship: ship) }
                    if card.run == nil || card.state == "finished" { changes(card) }
                    draft(card)
                    if let why = shipWhy(card), card.state != "running" {
                        Text(why).font(.lantern(.callout)).foregroundStyle(theme.muted).fixedSize(horizontal: false, vertical: true)
                    }
                    if !card.problems.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(Array(card.problems.enumerated()), id: \.offset) { _, p in
                                Text(p).font(.lantern(.callout)).foregroundStyle(theme.del).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    offers(card, ship: ship)
                    if let problem = ship.problem {
                        Text(problem).font(.lantern(.callout)).foregroundStyle(theme.del).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 16)
            }
            .onChange(of: card.offers) { _, _ in openLinkedPublish(card) }
            .onAppear { openLinkedPublish(card) }
        } else if let problem = ship.problem {
            ContentUnavailableView("Couldn't load the release", systemImage: "exclamationmark.triangle", description: Text(problem))
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func openLinkedPublish(_ card: RemoteShip) {
        guard target.publish, !linkHandled else { return }
        guard let offer = shipOffers(card).first(where: { $0.action == "publish" }) else { return }
        linkHandled = true
        confirming = offer
    }

    // MARK: Parts

    private func header(_ card: RemoteShip) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(stateWord(card))
                .font(.system(size: 13, weight: .bold)).tracking(0.4).textCase(.uppercase)
                .foregroundStyle(stateColor(card))
            Text(card.state == "running" || card.state == "finished" ? card.title : shipHeadline(card))
                .font(.lantern(.heading)).foregroundStyle(theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let published = card.published {
                Text(verbatim: "Published now: \(published) · This Mac runs \(card.installed)\(card.installedDev ? " (from source)" : "")")
                    .font(.lantern(.callout)).foregroundStyle(theme.ink2)
            }
        }
    }

    private func stateWord(_ card: RemoteShip) -> String {
        switch card.state {
        case "running": "Shipping"
        case "finished": card.run.map { $0.state == "done" ? "Done" : $0.state == "stopped" ? "Stopped" : "Failed" } ?? "Done"
        case "untrusted": "Not trusted yet"
        case "none": "No release here"
        default: card.needs == "none" ? "Up to date" : "Ready to ship"
        }
    }

    private func stateColor(_ card: RemoteShip) -> Color {
        switch card.state {
        case "running": theme.working
        case "finished": card.run?.state == "done" ? theme.done : card.run?.state == "stopped" ? theme.muted : theme.del
        case "untrusted", "none": theme.muted
        default: card.needs == "none" ? theme.done : theme.accentInk
        }
    }

    private func changes(_ card: RemoteShip) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !card.changes.isEmpty {
                Text("What goes out").font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink2)
                ForEach(Array(card.changes.enumerated()), id: \.offset) { _, c in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(c.kind)
                            .font(.system(size: 11, weight: .bold)).textCase(.uppercase)
                            .foregroundStyle(theme.muted)
                            .frame(width: 30, alignment: .leading)
                        // A commit title is text from the repository: shown as plain words, never as markup or a link.
                        Text(verbatim: c.title)
                            .font(.lantern(.callout)).foregroundStyle(theme.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 4)
                        Text([c.mac ? "Mac" : nil, c.phone ? "Phone" : nil].compactMap(\.self).joined(separator: " + "))
                            .font(.lantern(.footnote)).foregroundStyle(theme.faint).lineLimit(1)
                    }
                }
                if card.moreChanges {
                    Text("And more, on your Mac.").font(.lantern(.footnote)).foregroundStyle(theme.muted)
                }
            }
        }
    }

    private func draft(_ card: RemoteShip) -> some View {
        HStack(spacing: 8) {
            Circle().fill(draftColor(card.draft)).frame(width: 8, height: 8)
            Text(verbatim: card.draftNote).font(.lantern(.callout)).foregroundStyle(theme.ink2).fixedSize(horizontal: false, vertical: true)
        }
        .opacity(card.draftNote.isEmpty ? 0 : 1)
    }

    private func draftColor(_ state: String) -> Color {
        switch state {
        case "ready": theme.done
        case "building": theme.working
        case "failed": theme.del
        default: theme.faint
        }
    }

    private func runCard(_ run: RemoteShipRun, ship: ShipModel) -> some View {
        let progress = shipProgress(run)
        return VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(run.steps.enumerated()), id: \.offset) { _, step in
                HStack(spacing: 10) {
                    stepMark(step.state)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(verbatim: step.label).font(.lantern(.body)).foregroundStyle(step.state == "waiting" ? theme.muted : theme.ink)
                        if let error = step.error {
                            Text(verbatim: error).font(.lantern(.footnote)).foregroundStyle(theme.del).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Spacer(minLength: 4)
                    if step.secs > 0 { Text("\(step.secs)s").font(.lantern(.footnote).monospacedDigit()).foregroundStyle(theme.faint) }
                }
            }
            if let line = run.line, run.state == "running" {
                Text(verbatim: line).font(.system(size: 12, design: .monospaced)).foregroundStyle(theme.muted).lineLimit(2)
            }
            if let error = run.error, !run.steps.contains(where: { $0.error == error }) {
                Text(verbatim: error).font(.lantern(.callout)).foregroundStyle(theme.del).fixedSize(horizontal: false, vertical: true)
            }
            if run.state == "running" {
                Button(role: .destructive) { Task { await ship.stop() } } label: {
                    Text("Stop").font(.lantern(.body).weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
            }
        }
        .padding(14)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(theme.line, lineWidth: 0.5))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Step \(min(progress.done + 1, max(progress.total, 1))) of \(progress.total)")
    }

    @ViewBuilder private func stepMark(_ state: String) -> some View {
        switch state {
        case "done": Image(systemName: "checkmark.circle.fill").foregroundStyle(theme.done)
        case "running": ProgressView().controlSize(.small).tint(theme.working)
        case "failed": Image(systemName: "xmark.octagon.fill").foregroundStyle(theme.del)
        case "skipped": Image(systemName: "minus.circle").foregroundStyle(theme.faint)
        default: Image(systemName: "circle").foregroundStyle(theme.faint)
        }
    }

    @ViewBuilder private func offers(_ card: RemoteShip, ship: ShipModel) -> some View {
        let offers = shipOffers(card)
        if !offers.isEmpty {
            VStack(spacing: 10) {
                ForEach(offers, id: \.token) { offer in
                    let main = offer.action == "publish" || offer.which == card.recommended
                    Button { confirming = offer } label: {
                        Text(shipOfferLabel(offer))
                            .font(.lantern(.body).weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .foregroundStyle(main ? theme.onAccent : theme.ink)
                            .background(main ? theme.accent : theme.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(main ? Color.clear : theme.line, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

/// What a start asks before it goes: what it does, and the exact commands, in the order they run. Face ID follows the button.
struct ShipConfirm: View {
    let offer: RemoteShipOffer
    /// Which project, in words: a link from outside can open this screen, so the confirm says whose release it is.
    let project: String
    let starting: Bool
    let confirm: () async -> Void
    let cancel: () -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(verbatim: project).font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.muted)
                    Text(shipConfirmTitle(offer)).font(.lantern(.heading)).foregroundStyle(theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(shipConfirmNote(offer)).font(.lantern(.callout)).foregroundStyle(theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(Array(offer.steps.enumerated()), id: \.offset) { i, step in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: "\(i + 1). \(step.label)").font(.lantern(.callout).weight(.semibold)).foregroundStyle(theme.ink)
                                Text(verbatim: step.command)
                                    .font(.system(size: 12, design: .monospaced)).foregroundStyle(theme.muted)
                                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                            }
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .padding(20)
            }
            .background(theme.ground)
            // The button stays at the foot, so the half-height sheet and a large text size never cut it off.
            .scrollEdgeEffectStyle(.hard, for: .bottom)
            .safeAreaBar(edge: .bottom, spacing: 0) {
                VStack(spacing: 8) {
                    Button {
                        Task { await confirm() }
                    } label: {
                        HStack(spacing: 8) {
                            if starting { ProgressView().controlSize(.small).tint(theme.onAccent) }
                            Text(offer.action == "publish" ? "Publish" : "Ship")
                        }
                        .font(.lantern(.body).weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .foregroundStyle(theme.onAccent)
                        .background(theme.accent, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(starting)
                    Text("Face ID asks next.").font(.lantern(.footnote)).foregroundStyle(theme.muted).frame(maxWidth: .infinity)
                }
                .padding(.horizontal, 20)
                .padding(.top, 10)
                .padding(.bottom, 8)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

#if DEBUG
    import LanternDesign

    /// The release's lock-screen card and island, as the phone draws them, for a screenshot (the simulator's lock screen can't be shot).
    struct ShipLivePreview: View {
        var body: some View {
            ScrollView {
                VStack(spacing: 14) {
                    ForEach(Array(Fixture.shipProps.enumerated()), id: \.offset) { _, c in
                        ShipBanner(props: c.0, project: "lantern", folder: "/Users/aly/dev/lantern", stale: c.1)
                            .background(cardGround, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                    }
                    HStack(spacing: 24) {
                        ForEach(Array(Fixture.shipProps.prefix(3).enumerated()), id: \.offset) { _, c in
                            HStack(spacing: 34) {
                                ShipSymbol(props: c.0, stale: false, size: 14)
                                ShipIslandCompact(props: c.0, stale: false)
                            }
                            .padding(.horizontal, 12).frame(height: 36)
                            .background(.black, in: Capsule())
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 70)
            }
            .background(LinearGradient(colors: [Color(red: 0.16, green: 0.2, blue: 0.32), Color(red: 0.42, green: 0.3, blue: 0.22)], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        }
    }
#endif
