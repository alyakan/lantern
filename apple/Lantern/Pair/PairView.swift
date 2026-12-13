import LanternLink
import LanternStore
import SwiftUI
import VisionKit

/// Pairing: scan the code the Mac shows (Settings › Phone in Lantern), or paste its link, confirm the Mac it names, and pair.
struct PairView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var offer: PairingOffer?
    @State private var link = ""
    @State private var problem: String?
    @State private var pairing = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    VStack(spacing: 8) {
                        Text("Pair with your Mac")
                            .font(.lantern(.title))
                            .foregroundStyle(theme.ink)
                        Text("In Lantern on your Mac, open Settings › Phone and scan the code it shows.")
                            .font(.lantern(.callout))
                            .foregroundStyle(theme.muted)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.top, 12)

                    Scanner { found($0) }
                        .frame(maxWidth: 360)
                        .aspectRatio(1, contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(theme.line, lineWidth: 1))

                    PasteButton(payloadType: String.self) { strings in
                        if let text = strings.first { found(text) }
                    }
                    .buttonBorderShape(.capsule)
                    .tint(theme.accentInk)

                    if let problem {
                        Label(problem, systemImage: "exclamationmark.circle")
                            .font(.lantern(.footnote))
                            .foregroundStyle(theme.del)
                            .multilineTextAlignment(.center)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 32)
                .frame(maxWidth: .infinity)
            }
            .background(theme.ground)
            .scrollBounceBehavior(.basedOnSize)
        }
        .confirmationDialog(offer.map { "Pair with \($0.macName)?" } ?? "", isPresented: confirming, titleVisibility: .visible, presenting: offer) { _ in
            Button("Pair") { pair() }
            Button("Cancel", role: .cancel) { offer = nil }
        } message: { _ in
            Text("This phone will see and run that Mac's chats.")
        }
        .overlay {
            if pairing {
                ProgressView("Pairing…")
                    .padding(24)
                    .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            }
        }
    }

    private var confirming: Binding<Bool> {
        Binding(get: { offer != nil && !pairing }, set: { if !$0, !pairing { offer = nil } })
    }

    private func found(_ text: String) {
        guard offer == nil, !pairing else { return }
        switch model.preview(text) {
        case let .success(o):
            link = text
            problem = nil
            offer = o
        case let .failure(why):
            problem = why.message
        }
    }

    private func pair() {
        pairing = true
        Task {
            problem = await model.pair(link)
            pairing = false
            offer = nil
        }
    }
}

/// The camera, reading QR codes, where the device has one; elsewhere a quiet square that says so.
private struct Scanner: View {
    let found: (String) -> Void
    @Environment(\.theme) private var theme

    var body: some View {
        if DataScannerViewController.isSupported {
            QRScanner(found: found)
        } else {
            VStack(spacing: 10) {
                Image(systemName: "qrcode.viewfinder")
                    .font(.system(size: 56, weight: .light))
                    .foregroundStyle(theme.faint)
                Text("No camera here: paste the link instead.")
                    .font(.lantern(.footnote))
                    .foregroundStyle(theme.muted)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(theme.surface)
        }
    }
}

private struct QRScanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_: DataScannerViewController, context: Context) {
        context.coordinator.found = found
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator _: Coordinator) {
        scanner.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var found: (String) -> Void
        init(found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(_: DataScannerViewController, didAdd added: [RecognizedItem], allItems _: [RecognizedItem]) {
            for item in added {
                if case let .barcode(code) = item, let text = code.payloadStringValue {
                    found(text)
                    return
                }
            }
        }
    }
}
