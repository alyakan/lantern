// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// A phone's message.
public enum ClientMessage: Codable, Sendable, Hashable {
    /// `device_name`: the name the phone goes by on the Mac's device list (its first pairing sets it).
    /// `features`: what the phone can read beyond protocol 1 (see PHONE_EXTRAS); an older phone says nothing.
    case hello(Hello)
    case request(RequestPayload)
    /// A `type` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct Hello: Codable, Sendable, Hashable {
        public var appVersion: String
        public var deviceName: String
        public var features: [String]
        public var `protocol`: Int

        public init(appVersion: String, deviceName: String, features: [String] = [], `protocol`: Int) {
            self.appVersion = appVersion
            self.deviceName = deviceName
            self.features = features
            self.`protocol` = `protocol`
        }

        enum CodingKeys: String, CodingKey {
            case appVersion = "app_version"
            case deviceName = "device_name"
            case features
            case `protocol`
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            appVersion = try c.decode(String.self, forKey: .appVersion)
            deviceName = try c.decode(String.self, forKey: .deviceName)
            features = try c.decodeIfPresent([String].self, forKey: .features) ?? []
            `protocol` = try c.decode(Int.self, forKey: .protocol)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(appVersion, forKey: .appVersion)
            try c.encode(deviceName, forKey: .deviceName)
            try c.encode(features, forKey: .features)
            try c.encode(`protocol`, forKey: .protocol)
        }
    }

    public struct RequestPayload: Codable, Sendable, Hashable {
        public var id: Int
        public var request: Request

        public init(id: Int, request: Request) {
            self.id = id
            self.request = request
        }

        enum CodingKeys: String, CodingKey {
            case id
            case request
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(Int.self, forKey: .id)
            request = try c.decode(Request.self, forKey: .request)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(request, forKey: .request)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "type"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "hello": self = .hello(try Hello(from: decoder))
        case "request": self = .request(try RequestPayload(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case let .hello(payload):
            try c.encode("hello", forKey: .tag)
            try payload.encode(to: encoder)
        case let .request(payload):
            try c.encode("request", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
