import Foundation
import Testing
@testable import LanternProtocol

/// The generated types against messages as the Mac writes them: Fixtures/ is written by src-tauri's `cargo test`
/// (swift_types::export_swift_fixtures), from Rust values through the Mac's own serde.
@Suite("The protocol, as the Mac sends it")
struct ProtocolTests {
    private func fixture(_ name: String) throws -> Data {
        let url = try #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"), "no fixture \(name)")
        return try Data(contentsOf: url)
    }

    private func server(_ json: String) throws -> ServerMessage {
        try JSONDecoder().decode(ServerMessage.self, from: Data(json.utf8))
    }

    @Test(arguments: ["welcome", "chats", "event", "reset", "response", "plan"])
    func decodesEachFixture(_ name: String) throws {
        let message = try JSONDecoder().decode(ServerMessage.self, from: fixture(name))
        let decoded: String = switch message {
        case .welcome: "welcome"
        case .chats: "chats"
        case .event: "event"
        case .reset: "reset"
        case .response: "response"
        case .plan: "plan"
        default: "something else: \(message)"
        }
        #expect(decoded == name)
    }

    @Test func theWelcomeSaysWhatTheMacIs() throws {
        guard case let .welcome(welcome) = try JSONDecoder().decode(ServerMessage.self, from: fixture("welcome")) else {
            Issue.record("not a welcome")
            return
        }
        #expect(welcome.macName == "Aly's MacBook Pro")
        #expect(welcome.features.contains("controls"))
        #expect(welcome.hosts == ["192.168.1.20", "100.64.0.7"])
    }

    @Test func unknownTypeIsUnknown() throws {
        #expect(try server(#"{"type":"from_the_future","x":1}"#) == .unknown("from_the_future"))
    }

    @Test func unknownStatusIsUnknown() throws {
        let json = #"{"type":"chats","chats":[{"slot":"a","title":null,"project":null,"status":"dreaming","last_seq":1,"active_at":1,"permissions":null,"preset":null,"project_color":null,"workflow":null}]}"#
        guard case let .chats(list) = try server(json) else {
            Issue.record("not a chats message")
            return
        }
        #expect(list.chats.first?.status == .unknown("dreaming"))
    }

    @Test func unknownEventKindKeepsTheRestOfTheReset() throws {
        let json = #"{"type":"reset","slot":"a","seq":3,"page":0,"done":true,"hidden":0,"events":[{"kind":"teleported"},{"kind":"thinking"}]}"#
        guard case let .reset(reset) = try server(json) else {
            Issue.record("not a reset")
            return
        }
        #expect(reset.events == [.unknown("teleported"), .thinking])
    }

    @Test func missingDefaultedFieldsTakeTheirDefault() throws {
        guard case let .welcome(welcome) = try server(#"{"type":"welcome","protocol":1,"app_version":"0.1.0","mac_name":"Mac","epoch":1}"#) else {
            Issue.record("not a welcome")
            return
        }
        #expect(welcome.hosts == [])
        #expect(welcome.features == [])
    }

    @Test func bigIntegersAreExact() throws {
        let json = #"{"type":"chats","chats":[{"slot":"a","title":null,"project":null,"status":"idle","last_seq":9007199254740991,"active_at":1733000000000,"permissions":null,"preset":null,"project_color":null,"workflow":null}]}"#
        guard case let .chats(list) = try server(json) else {
            Issue.record("not a chats message")
            return
        }
        #expect(list.chats.first?.activeAt == 1_733_000_000_000)
        #expect(list.chats.first?.lastSeq == 9_007_199_254_740_991)
    }

    @Test func requestOmitsNils() throws {
        let message = ClientMessage.request(.init(id: 7, request: .send(.init(clientId: "c1", slot: "a", text: "hi"))))
        let object = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(message))
        guard case let .object(top) = object, case let .object(request)? = top["request"] else {
            Issue.record("not an object: \(object)")
            return
        }
        #expect(top["type"] == .string("request"))
        #expect(top["id"] == .number(7))
        #expect(request["op"] == .string("send"))
        #expect(request["text"] == .string("hi"))
        #expect(request["client_id"] == .string("c1"))
        #expect(request["images"] == nil)
    }

    @Test(arguments: ["welcome", "chats", "event", "reset", "response", "plan"])
    func roundTripKeepsWhatTheMacSent(_ name: String) throws {
        let data = try fixture(name)
        let original = try JSONDecoder().decode(JSONValue.self, from: data)
        let again = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(JSONDecoder().decode(ServerMessage.self, from: data)))
        #expect(withoutNulls(again) == withoutNulls(original))
    }

    /// A null and a missing key are the same to both sides: the Swift types leave out what is nil.
    private func withoutNulls(_ value: JSONValue) -> JSONValue {
        switch value {
        case let .object(fields): .object(fields.filter { $0.value != .null }.mapValues(withoutNulls))
        case let .array(items): .array(items.map(withoutNulls))
        default: value
        }
    }
}
