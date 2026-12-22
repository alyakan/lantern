// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// How far a thread's own checklist (its checklist_set plan) has got, for the pill on the threads line: counts and the step it is
/// on, never anything else the thread wrote. `parked`: its turn ended with a background job still running, so it waits on that
/// (`waiting_on` names the job).
public struct RemoteThreadProgress: Codable, Sendable, Hashable {
    public var done: Int
    public var parked: Bool?
    public var step: String?
    public var total: Int
    public var waitingOn: String?

    public init(done: Int, parked: Bool? = nil, step: String? = nil, total: Int, waitingOn: String? = nil) {
        self.done = done
        self.parked = parked
        self.step = step
        self.total = total
        self.waitingOn = waitingOn
    }

    enum CodingKeys: String, CodingKey {
        case done
        case parked
        case step
        case total
        case waitingOn = "waiting_on"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        done = try c.decode(Int.self, forKey: .done)
        parked = try c.decodeIfPresent(Bool.self, forKey: .parked)
        step = try c.decodeIfPresent(String.self, forKey: .step)
        total = try c.decode(Int.self, forKey: .total)
        waitingOn = try c.decodeIfPresent(String.self, forKey: .waitingOn)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(done, forKey: .done)
        try c.encodeIfPresent(parked, forKey: .parked)
        try c.encodeIfPresent(step, forKey: .step)
        try c.encode(total, forKey: .total)
        try c.encodeIfPresent(waitingOn, forKey: .waitingOn)
    }
}
