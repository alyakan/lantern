/// An open channel to the Mac: whole messages in and out, each split into frames that fit a Noise message, with a flag
/// inside every encrypted frame (more to come, or the last), as the Mac's Channel does (secure.rs). After its first error
/// it refuses everything: the connection has to go.
public final class Channel {
    static let noiseMax = 65535
    static let chunk = noiseMax - 16 - 1
    /// The biggest message either side takes.
    public static let maxMessage = 8 << 20

    private let sendCipher: CipherState
    private let receiveCipher: CipherState
    private var partial: [UInt8] = []
    private var broken = false

    public init(send: CipherState, receive: CipherState) {
        sendCipher = send
        receiveCipher = receive
    }

    /// The frames that carry `plain`, to send in order.
    public func seal(_ plain: [UInt8]) throws -> [[UInt8]] {
        guard !broken else { throw NoiseError.closed }
        guard plain.count <= Self.maxMessage else { throw NoiseError.tooBig }
        var chunks: [ArraySlice<UInt8>] = stride(from: 0, to: plain.count, by: Self.chunk).map { plain[$0 ..< min($0 + Self.chunk, plain.count)] }
        if chunks.isEmpty { chunks = [[]] }
        do {
            return try chunks.enumerated().map { i, chunk in
                try sendCipher.encrypt(ad: [], [i == chunks.count - 1 ? 1 : 0] + chunk)
            }
        } catch {
            broken = true
            throw error
        }
    }

    /// Reads a frame: the whole message once its last frame is in, nil before. Throws (and closes) on a bad one.
    public func open(_ frame: [UInt8]) throws -> [UInt8]? {
        guard !broken else { throw NoiseError.closed }
        do {
            guard frame.count <= Self.noiseMax else { throw NoiseError.frameTooBig }
            let plain = try receiveCipher.decrypt(ad: [], frame)
            guard let flag = plain.first else { throw NoiseError.emptyFrame }
            guard partial.count + plain.count - 1 <= Self.maxMessage else { throw NoiseError.macMessageTooBig }
            guard flag == 0 || flag == 1 else { throw NoiseError.badFlag }
            partial += plain.dropFirst()
            if flag == 0 { return nil }
            defer { partial = [] }
            return partial
        } catch {
            broken = true
            throw error
        }
    }
}
