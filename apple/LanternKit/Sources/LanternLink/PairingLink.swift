import Foundation

/// What a pairing QR code offers (the Mac's pairing::pairing_link):
/// lantern://pair?v=1&k=<Mac's key>&s=<one-time secret>&h=<addresses>&p=<port>&n=<Mac's name>&e=<expires, ms>
nonisolated public struct PairingOffer: Equatable, Sendable {
    public var macKey: [UInt8]
    public var secret: [UInt8]
    /// The Mac's addresses on its networks, for when Bonjour finds nothing.
    public var hosts: [String]
    public var port: Int
    public var macName: String
    /// Milliseconds since 1970.
    public var expiresAt: Double

    public init(macKey: [UInt8], secret: [UInt8], hosts: [String], port: Int, macName: String, expiresAt: Double) {
        self.macKey = macKey
        self.secret = secret
        self.hosts = hosts
        self.port = port
        self.macName = macName
        self.expiresAt = expiresAt
    }
}

/// Why a scanned code isn't an offer, in words for the user.
nonisolated public struct PairingCodeError: Error, Equatable, LocalizedError {
    public let message: String
    public init(message: String) { self.message = message }
    public var errorDescription: String? { message }
}

/// An IPv4 address on a private network, or on Tailscale's (100.64.0.0/10): the only kinds the phone dials from a code.
nonisolated private func privateIPv4(_ h: String) -> Bool {
    let parts = h.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 4, parts.allSatisfy({ (1 ... 3).contains($0.count) && $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }) else { return false }
    let n = parts.compactMap { Int($0) }
    guard n.count == 4, n.allSatisfy({ $0 <= 255 }) else { return false }
    let (a, b) = (n[0], n[1])
    return a == 10 || (a == 172 && (16 ... 31).contains(b)) || (a == 192 && b == 168) || (a == 100 && (64 ... 127).contains(b))
}

nonisolated private func query(_ link: String) -> [String: String]? {
    let text = link.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let match = text.range(of: #"^lantern://pair/?\?"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
    var q: [String: String] = [:]
    for part in text[match.upperBound...].split(separator: "&", omittingEmptySubsequences: false) {
        guard let eq = part.firstIndex(of: "=") else { continue }
        guard let key = String(part[..<eq]).removingPercentEncoding, let value = String(part[part.index(after: eq)...]).removingPercentEncoding else { return nil }
        // The first of a repeated key counts, as a person reading the code would take it.
        if q[key] == nil { q[key] = value }
    }
    return q
}

/// The offer a scanned code carries, or why it isn't one (another app's code, a damaged one, one that expired). `now`: ms since 1970.
nonisolated public func readPairingLink(_ link: String, now: Double) -> Result<PairingOffer, PairingCodeError> {
    guard let q = query(link) else { return .failure(.init(message: "That isn't a Lantern pairing code.")) }
    guard q["v"] == "1" else { return .failure(.init(message: "That code is from a newer Lantern. Update this app.")) }
    let damaged = PairingCodeError(message: "That code is damaged. Show a new one on your Mac.")
    guard let macKey = try? Base64URL.decode(q["k"] ?? ""), let secret = try? Base64URL.decode(q["s"] ?? ""),
          macKey.count == 32, secret.count == 32,
          let port = Int(q["p"] ?? ""), (1 ... 65535).contains(port),
          let expiresAt = Double(q["e"] ?? ""), expiresAt.isFinite
    else { return .failure(damaged) }
    if now >= expiresAt { return .failure(.init(message: "That code has expired. Show a new one on your Mac.")) }
    let hosts = (q["h"] ?? "").split(separator: ",").map(String.init).filter(privateIPv4)
    let name = String((q["n"] ?? "").prefix(60))
    return .success(PairingOffer(macKey: macKey, secret: secret, hosts: hosts, port: port, macName: name.isEmpty ? "Mac" : name, expiresAt: expiresAt))
}
