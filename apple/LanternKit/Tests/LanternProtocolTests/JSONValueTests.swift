import Foundation
import Testing
@testable import LanternProtocol

@Suite("JSONValue")
struct JSONValueTests {
    private func decode(_ json: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    }

    @Test func decodesEveryKind() throws {
        let value = try decode(#"{"a":null,"b":true,"c":1.5,"d":"x","e":[1],"f":{"g":2}}"#)
        #expect(value == .object([
            "a": .null,
            "b": .bool(true),
            "c": .number(1.5),
            "d": .string("x"),
            "e": .array([.number(1)]),
            "f": .object(["g": .number(2)]),
        ]))
    }

    @Test func roundTrips() throws {
        let value = try decode(#"{"list":[true,null,"s",{"n":-3.25}],"empty":{}}"#)
        let again = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(value))
        #expect(again == value)
    }

    @Test func integersStayExact() throws {
        #expect(try decode("1733000000000") == .number(1_733_000_000_000))
    }
}
