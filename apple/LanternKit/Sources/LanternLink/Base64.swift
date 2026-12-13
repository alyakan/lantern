import Foundation

/// URL-safe base64 without padding: how the QR code carries keys, and how the paired Mac is kept.
nonisolated public enum Base64URL {
    public struct Invalid: Error {}

    public static func encode(_ bytes: [UInt8]) -> String {
        Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public static func decode(_ text: String) throws -> [UInt8] {
        guard text.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { throw Invalid() }
        var b = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        b += String(repeating: "=", count: (4 - b.count % 4) % 4)
        guard let data = Data(base64Encoded: b) else { throw Invalid() }
        return Array(data)
    }
}

/// Standard base64, with padding: what the Mac and the notification extension read for the push key.
nonisolated public func toBase64(_ bytes: [UInt8]) -> String {
    Data(bytes).base64EncodedString()
}
