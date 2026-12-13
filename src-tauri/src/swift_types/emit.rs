//! JSON Schema (as schemars writes it for the protocol's types) to Swift. Only the shapes the protocol uses are handled;
//! anything else is an error naming the type, never a guess.

use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fmt::Write as _;

/// The first line of every generated file.
pub(crate) const HEADER: &str = "// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.\n";

/// What Swift won't take as a name unless it is in backticks.
const KEYWORDS: &[&str] = &[
    "associatedtype", "class", "deinit", "enum", "extension", "fileprivate", "func", "import", "init", "inout", "internal", "let", "open", "operator", "private", "protocol", "public", "rethrows",
    "static", "struct", "subscript", "typealias", "var", "break", "case", "catch", "continue", "default", "defer", "do", "else", "fallthrough", "for", "guard", "if", "in", "repeat", "return", "throw",
    "switch", "where", "while", "as", "false", "is", "nil", "self", "Self", "super", "throws", "true", "try", "type", "Type", "Any",
];

/// One Swift file for the protocol type `name`, from its schema. `top_level` is every type that gets a file of its own: a
/// union's payload struct is renamed when it would hide one of them.
pub(crate) fn emit(name: &str, schema: &Value, top_level: &BTreeSet<String>) -> Result<String, String> {
    let fail = |why: String| format!("{name}: {why}");
    let mut out = String::from(HEADER);
    out.push_str("import Foundation\n\n");
    let obj = schema.as_object().ok_or_else(|| fail("the schema is not an object".into()))?;
    if obj.contains_key("enum") {
        string_enum(&mut out, name, obj).map_err(fail)?;
    } else if let Some(variants) = obj.get("oneOf") {
        union(&mut out, name, obj, variants, top_level).map_err(fail)?;
    } else if obj.get("type") == Some(&Value::from("object")) {
        doc(&mut out, obj, "");
        structure(&mut out, name, obj, None, "").map_err(fail)?;
    } else {
        return Err(fail(format!("no rule for a type shaped {}", keys(obj))));
    }
    Ok(out)
}

fn keys(obj: &Map<String, Value>) -> String {
    obj.keys().cloned().collect::<Vec<_>>().join(", ")
}

/// `needs_you` → `needsYou`; `last_seq` → `lastSeq`. Anything that isn't a letter or a digit splits words.
fn camel(raw: &str) -> String {
    let mut out = String::new();
    for (i, word) in raw.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).enumerate() {
        let mut chars = word.chars();
        let first = chars.next().unwrap();
        if i == 0 {
            out.push(first.to_ascii_lowercase());
        } else {
            out.push(first.to_ascii_uppercase());
        }
        out.push_str(chars.as_str());
    }
    if out.starts_with(|c: char| c.is_ascii_digit()) {
        out.insert(0, '_');
    }
    out
}

/// `list_chats` → `ListChats`.
fn pascal(raw: &str) -> String {
    let c = camel(raw);
    let mut chars = c.chars();
    chars.next().map(|f| f.to_ascii_uppercase().to_string() + chars.as_str()).unwrap_or_default()
}

/// A name as Swift code: in backticks when it is a keyword.
fn ident(name: &str) -> String {
    if KEYWORDS.contains(&name) {
        format!("`{name}`")
    } else {
        name.to_string()
    }
}

/// The schema's description as `///` lines.
fn doc(out: &mut String, obj: &Map<String, Value>, indent: &str) {
    if let Some(text) = obj.get("description").and_then(Value::as_str) {
        for line in text.lines() {
            let line = line.trim_end();
            if line.is_empty() {
                let _ = writeln!(out, "{indent}///");
            } else {
                let _ = writeln!(out, "{indent}/// {line}");
            }
        }
    }
}

const CONFORMS: &str = "Codable, Sendable, Hashable";

fn string_enum(out: &mut String, name: &str, obj: &Map<String, Value>) -> Result<(), String> {
    if obj.get("type") != Some(&Value::from("string")) {
        return Err("an enum that isn't of strings".into());
    }
    let values: Vec<&str> = obj["enum"].as_array().ok_or("enum is not a list")?.iter().map(|v| v.as_str().ok_or("an enum value that isn't a string")).collect::<Result<_, _>>()?;
    let cases: Vec<(String, &str)> = values.iter().map(|v| (camel(v), *v)).collect();
    if cases.iter().any(|(c, _)| c == "unknown" || c.is_empty()) {
        return Err("an enum value that can't be a case (unknown, or empty)".into());
    }
    doc(out, obj, "");
    let _ = writeln!(out, "public enum {name}: {CONFORMS} {{");
    for (case, _) in &cases {
        let _ = writeln!(out, "    case {}", ident(case));
    }
    out.push_str("    /// A value this phone doesn't know yet (sent by a newer Mac).\n    case unknown(String)\n\n");
    out.push_str("    /// Every value this phone knows.\n");
    let _ = writeln!(out, "    public static let known: [{name}] = [{}]\n", cases.iter().map(|(c, _)| format!(".{}", ident(c))).collect::<Vec<_>>().join(", "));
    out.push_str("    public init(rawValue: String) {\n        switch rawValue {\n");
    for (case, raw) in &cases {
        let _ = writeln!(out, "        case \"{raw}\": self = .{}", ident(case));
    }
    out.push_str("        default: self = .unknown(rawValue)\n        }\n    }\n\n");
    out.push_str("    public var rawValue: String {\n        switch self {\n");
    for (case, raw) in &cases {
        let _ = writeln!(out, "        case .{}: \"{raw}\"", ident(case));
    }
    out.push_str("        case let .unknown(value): value\n        }\n    }\n\n");
    out.push_str("    public init(from decoder: Decoder) throws {\n        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))\n    }\n\n");
    out.push_str("    public func encode(to encoder: Encoder) throws {\n        var c = encoder.singleValueContainer()\n        try c.encode(rawValue)\n    }\n}\n");
    Ok(())
}

/// A field's Swift type, and whether the JSON may leave it out or send null (then the field is Optional, unless it has a
/// default to stand in).
struct FieldType {
    swift: String,
    nullable: bool,
}

fn field_type(schema: &Value) -> Result<FieldType, String> {
    if schema == &Value::Bool(true) {
        return Ok(FieldType { swift: "JSONValue".into(), nullable: true });
    }
    let obj = schema.as_object().ok_or_else(|| format!("a field schema {schema}"))?;
    if let Some(r) = obj.get("$ref").and_then(Value::as_str) {
        let name = r.strip_prefix("#/$defs/").ok_or_else(|| format!("a $ref outside $defs: {r}"))?;
        return Ok(FieldType { swift: name.to_string(), nullable: false });
    }
    if let Some(any) = obj.get("anyOf").and_then(Value::as_array) {
        let null = Value::from("null");
        let (nulls, rest): (Vec<&Value>, Vec<&Value>) = any.iter().partition(|v| v.get("type") == Some(&null));
        if nulls.len() == 1 && rest.len() == 1 {
            let inner = field_type(rest[0])?;
            return Ok(FieldType { swift: inner.swift, nullable: true });
        }
        return Err(format!("an anyOf that isn't one type or null: {schema}"));
    }
    if obj.contains_key("const") || obj.contains_key("enum") || obj.contains_key("oneOf") || obj.contains_key("allOf") {
        return Err(format!("a field shaped {}", keys(obj)));
    }
    let (kind, nullable) = match obj.get("type") {
        Some(Value::String(t)) => (t.as_str(), false),
        Some(Value::Array(ts)) => {
            let named: Vec<&str> = ts.iter().filter_map(Value::as_str).filter(|t| *t != "null").collect();
            if named.len() != 1 || ts.len() != 2 {
                return Err(format!("a field of several types: {schema}"));
            }
            (named[0], true)
        }
        _ => return Err(format!("a field with no type: {schema}")),
    };
    let swift = match kind {
        "string" => "String".to_string(),
        "boolean" => "Bool".to_string(),
        "integer" => "Int".to_string(),
        "number" => "Double".to_string(),
        "array" => format!("[{}]", field_type(obj.get("items").ok_or("an array with no items")?)?.swift),
        "object" => match obj.get("additionalProperties") {
            Some(v) if v != &Value::Bool(false) => format!("[String: {}]", field_type(v)?.swift),
            _ => return Err(format!("an inline object: {schema}")),
        },
        other => return Err(format!("a field of type {other}")),
    };
    Ok(FieldType { swift, nullable })
}

/// What stands in for a field the JSON leaves out, when the Rust side gives it `#[serde(default)]` and it isn't an Option.
fn default_literal(schema: &Value) -> Option<&'static str> {
    match schema.get("default")? {
        Value::Array(a) if a.is_empty() => Some("[]"),
        Value::Bool(false) => Some("false"),
        Value::Number(n) if n.as_f64() == Some(0.0) => Some("0"),
        Value::String(s) if s.is_empty() => Some("\"\""),
        _ => None,
    }
}

struct Field {
    json: String,
    swift_name: String,
    swift_type: String,
    optional: bool,
    default: Option<&'static str>,
    doc: Option<Map<String, Value>>,
}

/// A struct of `obj`'s properties (leaving out the union's tag, `skip`), at `indent`.
fn structure(out: &mut String, name: &str, obj: &Map<String, Value>, skip: Option<&str>, indent: &str) -> Result<(), String> {
    let empty = Map::new();
    let props = obj.get("properties").and_then(Value::as_object).unwrap_or(&empty);
    let required: BTreeSet<&str> = obj.get("required").and_then(Value::as_array).map(|r| r.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let mut fields = Vec::new();
    for (json, schema) in props {
        if Some(json.as_str()) == skip {
            continue;
        }
        let t = field_type(schema).map_err(|e| format!("field {json}: {e}"))?;
        let default = if t.nullable { None } else { default_literal(schema) };
        let optional = default.is_none() && (t.nullable || !required.contains(json.as_str()));
        let swift_type = if optional { format!("{}?", t.swift) } else { t.swift };
        fields.push(Field { json: json.clone(), swift_name: camel(json), swift_type, optional, default, doc: schema.as_object().cloned() });
    }
    let inner = format!("{indent}    ");
    let _ = writeln!(out, "{indent}public struct {name}: {CONFORMS} {{");
    for f in &fields {
        if let Some(d) = &f.doc {
            doc(out, d, &inner);
        }
        let _ = writeln!(out, "{inner}public var {}: {}", ident(&f.swift_name), f.swift_type);
    }
    // The memberwise init, its parameters in alphabetical order (the order the schema lists them).
    let params: Vec<String> = fields
        .iter()
        .map(|f| {
            let fallback = if f.optional { " = nil".to_string() } else { f.default.map(|d| format!(" = {d}")).unwrap_or_default() };
            format!("{}: {}{fallback}", ident(&f.swift_name), f.swift_type)
        })
        .collect();
    let _ = writeln!(out, "\n{inner}public init({}) {{", params.join(", "));
    for f in &fields {
        let n = ident(&f.swift_name);
        let _ = writeln!(out, "{inner}    self.{n} = {n}");
    }
    let _ = writeln!(out, "{inner}}}");
    if fields.is_empty() {
        let _ = writeln!(out, "\n{inner}public init(from decoder: Decoder) throws {{}}\n\n{inner}public func encode(to encoder: Encoder) throws {{}}");
        let _ = writeln!(out, "{indent}}}");
        return Ok(());
    }
    let _ = writeln!(out, "\n{inner}enum CodingKeys: String, CodingKey {{");
    for f in &fields {
        if f.swift_name == f.json {
            let _ = writeln!(out, "{inner}    case {}", ident(&f.swift_name));
        } else {
            let _ = writeln!(out, "{inner}    case {} = \"{}\"", ident(&f.swift_name), f.json);
        }
    }
    let _ = writeln!(out, "{inner}}}");
    let _ = writeln!(out, "\n{inner}public init(from decoder: Decoder) throws {{\n{inner}    let c = try decoder.container(keyedBy: CodingKeys.self)");
    for f in &fields {
        let n = ident(&f.swift_name);
        let key = &f.swift_name;
        let base = f.swift_type.trim_end_matches('?');
        if f.optional {
            let _ = writeln!(out, "{inner}    {n} = try c.decodeIfPresent({base}.self, forKey: .{key})");
        } else if let Some(d) = f.default {
            let _ = writeln!(out, "{inner}    {n} = try c.decodeIfPresent({base}.self, forKey: .{key}) ?? {d}");
        } else {
            let _ = writeln!(out, "{inner}    {n} = try c.decode({base}.self, forKey: .{key})");
        }
    }
    let _ = writeln!(out, "{inner}}}");
    let _ = writeln!(out, "\n{inner}public func encode(to encoder: Encoder) throws {{\n{inner}    var c = encoder.container(keyedBy: CodingKeys.self)");
    for f in &fields {
        let n = ident(&f.swift_name);
        let call = if f.optional { "encodeIfPresent" } else { "encode" };
        let _ = writeln!(out, "{inner}    try c.{call}({n}, forKey: .{})", f.swift_name);
    }
    let _ = writeln!(out, "{inner}}}");
    let _ = writeln!(out, "{indent}}}");
    Ok(())
}

/// The property every variant of a union fixes with a `const`: its tag (`type`, `op` or `kind`).
fn tag_of(variants: &[Value]) -> Result<String, String> {
    let mut tag: Option<String> = None;
    for v in variants {
        let props = v.get("properties").and_then(Value::as_object).ok_or("a variant with no properties")?;
        let found: Vec<&String> = props.iter().filter(|(_, p)| p.get("const").is_some()).map(|(k, _)| k).collect();
        if found.len() != 1 {
            return Err("a variant without exactly one const tag".into());
        }
        match &tag {
            None => tag = Some(found[0].clone()),
            Some(t) if t == found[0] => {}
            Some(_) => return Err("variants tagged by different properties".into()),
        }
    }
    tag.ok_or_else(|| "a union with no variants".into())
}

fn union(out: &mut String, name: &str, obj: &Map<String, Value>, variants: &Value, top_level: &BTreeSet<String>) -> Result<(), String> {
    let variants = variants.as_array().ok_or("oneOf is not a list")?;
    if variants.iter().any(|v| v.get("type") != Some(&Value::from("object"))) {
        return Err("a union variant that isn't an object".into());
    }
    let tag = tag_of(variants)?;
    struct Variant<'a> {
        raw: String,
        case: String,
        payload: Option<String>,
        schema: &'a Map<String, Value>,
    }
    let mut list = Vec::new();
    for v in variants {
        let schema = v.as_object().unwrap();
        let raw = schema["properties"][&tag]["const"].as_str().ok_or("a tag that isn't a string")?.to_string();
        let has_fields = schema["properties"].as_object().unwrap().len() > 1;
        let payload = has_fields.then(|| {
            let p = pascal(&raw);
            if top_level.contains(&p) || p == name {
                format!("{p}Payload")
            } else {
                p
            }
        });
        let case = camel(&raw);
        if case == "unknown" {
            return Err("a variant called unknown".into());
        }
        list.push(Variant { raw, case, payload, schema });
    }
    doc(out, obj, "");
    let _ = writeln!(out, "public enum {name}: {CONFORMS} {{");
    for v in &list {
        doc(out, v.schema, "    ");
        match &v.payload {
            Some(p) => {
                let _ = writeln!(out, "    case {}({p})", ident(&v.case));
            }
            None => {
                let _ = writeln!(out, "    case {}", ident(&v.case));
            }
        }
    }
    let _ = writeln!(out, "    /// A `{tag}` this phone doesn't know yet (sent by a newer Mac).\n    case unknown(String)");
    for v in &list {
        if let Some(p) = &v.payload {
            out.push('\n');
            structure(out, p, v.schema, Some(&tag), "    ").map_err(|e| format!("variant {}: {e}", v.raw))?;
        }
    }
    let _ = writeln!(out, "\n    private enum TagKey: String, CodingKey {{\n        case tag = \"{tag}\"\n    }}");
    out.push_str("\n    public init(from decoder: Decoder) throws {\n        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)\n        switch tag {\n");
    for v in &list {
        match &v.payload {
            Some(p) => {
                let _ = writeln!(out, "        case \"{}\": self = .{}(try {p}(from: decoder))", v.raw, ident(&v.case));
            }
            None => {
                let _ = writeln!(out, "        case \"{}\": self = .{}", v.raw, ident(&v.case));
            }
        }
    }
    out.push_str("        default: self = .unknown(tag)\n        }\n    }\n");
    out.push_str("\n    public func encode(to encoder: Encoder) throws {\n        var c = encoder.container(keyedBy: TagKey.self)\n        switch self {\n");
    for v in &list {
        match &v.payload {
            Some(_) => {
                let _ = writeln!(out, "        case let .{}(payload):\n            try c.encode(\"{}\", forKey: .tag)\n            try payload.encode(to: encoder)", ident(&v.case), v.raw);
            }
            None => {
                let _ = writeln!(out, "        case .{}:\n            try c.encode(\"{}\", forKey: .tag)", ident(&v.case), v.raw);
            }
        }
    }
    out.push_str("        case let .unknown(tag):\n            try c.encode(tag, forKey: .tag)\n        }\n    }\n}\n");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn names(extra: &[&str]) -> BTreeSet<String> {
        extra.iter().map(|s| s.to_string()).collect()
    }

    fn swift(name: &str, schema: Value) -> String {
        emit(name, &schema, &names(&[name])).unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn string_enum_has_an_unknown_case() {
        let out = swift("ChatStatus", json!({"description": "Where a chat stands.", "type": "string", "enum": ["needs_you", "working"]}));
        assert!(out.contains("/// Where a chat stands.\npublic enum ChatStatus: Codable, Sendable, Hashable {"), "{out}");
        assert!(out.contains("    case needsYou\n"), "{out}");
        assert!(out.contains("    case unknown(String)\n"), "{out}");
        assert!(out.contains("case .needsYou: \"needs_you\""), "{out}");
        assert!(out.contains("case \"needs_you\": self = .needsYou"), "{out}");
        assert!(out.contains("default: self = .unknown(rawValue)"), "{out}");
    }

    #[test]
    fn optional_and_nullable_fields() {
        let out = swift(
            "RemoteChat",
            json!({"type": "object", "required": ["slot", "title"], "properties": {
                "slot": {"type": "string"},
                "title": {"type": ["string", "null"]},
                "preview": {"type": ["string", "null"], "default": null},
                "permissions": {"anyOf": [{"$ref": "#/$defs/RemotePermissions"}, {"type": "null"}]},
            }}),
        );
        assert!(out.contains("public struct RemoteChat: Codable, Sendable, Hashable {"), "{out}");
        assert!(out.contains("    public var slot: String\n"), "{out}");
        assert!(out.contains("    public var title: String?\n"), "{out}");
        assert!(out.contains("    public var preview: String?\n"), "{out}");
        assert!(out.contains("    public var permissions: RemotePermissions?\n"), "{out}");
        assert!(out.contains("slot = try c.decode(String.self, forKey: .slot)"), "{out}");
        assert!(out.contains("title = try c.decodeIfPresent(String.self, forKey: .title)"), "{out}");
        assert!(out.contains("try c.encodeIfPresent(title, forKey: .title)"), "{out}");
        assert!(out.contains("try c.encode(slot, forKey: .slot)"), "{out}");
        // The memberwise init: alphabetical, with nil for what may be missing.
        assert!(out.contains("public init(permissions: RemotePermissions? = nil, preview: String? = nil, slot: String, title: String? = nil)"), "{out}");
    }

    #[test]
    fn serde_default_is_not_optional() {
        let out = swift(
            "Welcome",
            json!({"type": "object", "required": [], "properties": {
                "hosts": {"type": "array", "items": {"type": "string"}, "default": []},
                "summary": {"type": "boolean", "default": false},
                "approvals": {"type": "integer", "format": "uint32", "minimum": 0, "default": 0},
            }}),
        );
        assert!(out.contains("    public var hosts: [String]\n"), "{out}");
        assert!(out.contains("hosts = try c.decodeIfPresent([String].self, forKey: .hosts) ?? []"), "{out}");
        assert!(out.contains("summary = try c.decodeIfPresent(Bool.self, forKey: .summary) ?? false"), "{out}");
        assert!(out.contains("approvals = try c.decodeIfPresent(Int.self, forKey: .approvals) ?? 0"), "{out}");
        assert!(out.contains("hosts: [String] = []"), "{out}");
    }

    #[test]
    fn integers_are_int_and_floats_double() {
        let out = swift(
            "Nums",
            json!({"type": "object", "required": ["seq", "used", "at"], "properties": {
                "seq": {"type": "integer", "format": "uint64", "minimum": 0},
                "used": {"type": "number", "format": "double"},
                "at": {"type": ["integer", "null"], "format": "uint64", "minimum": 0},
            }}),
        );
        assert!(out.contains("    public var seq: Int\n"), "{out}");
        assert!(out.contains("    public var used: Double\n"), "{out}");
        assert!(out.contains("    public var at: Int?\n"), "{out}");
    }

    #[test]
    fn maps_arrays_and_free_json() {
        let out = swift(
            "Bag",
            json!({"type": "object", "required": ["answers", "ids", "change"], "properties": {
                "answers": {"type": ["object", "null"], "additionalProperties": {"type": "string"}},
                "ids": {"type": "array", "items": {"$ref": "#/$defs/RemoteTodo"}},
                "change": true,
            }}),
        );
        assert!(out.contains("    public var answers: [String: String]?\n"), "{out}");
        assert!(out.contains("    public var ids: [RemoteTodo]\n"), "{out}");
        // Free-form JSON is always optional: a missing key and a null are the same thing to the Mac.
        assert!(out.contains("    public var change: JSONValue?\n"), "{out}");
    }

    #[test]
    fn tagged_union_nests_payloads() {
        let out = swift(
            "ServerMessage",
            json!({"description": "Lantern's message.", "oneOf": [
                {"description": "The answer to Hello.", "type": "object", "required": ["type", "protocol"], "properties": {
                    "type": {"type": "string", "const": "welcome"},
                    "protocol": {"type": "integer", "format": "uint32", "minimum": 0},
                }},
                {"type": "object", "required": ["type"], "properties": {"type": {"type": "string", "const": "list_chats"}}},
            ]}),
        );
        assert!(out.contains("public enum ServerMessage: Codable, Sendable, Hashable {"), "{out}");
        assert!(out.contains("    /// The answer to Hello.\n    case welcome(Welcome)\n"), "{out}");
        assert!(out.contains("    case listChats\n"), "{out}");
        assert!(out.contains("    case unknown(String)\n"), "{out}");
        assert!(out.contains("    public struct Welcome: Codable, Sendable, Hashable {"), "{out}");
        // The tag isn't a field of the payload.
        assert!(!out.contains("public var `type`"), "{out}");
        assert!(out.contains("case tag = \"type\""), "{out}");
        assert!(out.contains("case \"welcome\": self = .welcome(try Welcome(from: decoder))"), "{out}");
        assert!(out.contains("case \"list_chats\": self = .listChats"), "{out}");
        assert!(out.contains("default: self = .unknown(tag)"), "{out}");
        assert!(out.contains("try c.encode(\"welcome\", forKey: .tag)"), "{out}");
        assert!(out.contains("try payload.encode(to: encoder)"), "{out}");
    }

    #[test]
    fn a_payload_named_like_a_top_level_type_is_renamed() {
        // ClientMessage's "request" variant carries a field of the top-level type Request: its payload can't be called Request.
        let schema = json!({"oneOf": [
            {"type": "object", "required": ["type", "request"], "properties": {
                "type": {"type": "string", "const": "request"},
                "request": {"$ref": "#/$defs/Request"},
            }},
        ]});
        let out = emit("ClientMessage", &schema, &names(&["ClientMessage", "Request"])).unwrap();
        assert!(out.contains("case request(RequestPayload)"), "{out}");
        assert!(out.contains("public struct RequestPayload: Codable, Sendable, Hashable {"), "{out}");
        assert!(out.contains("public var request: Request\n"), "{out}");
    }

    #[test]
    fn keywords_are_escaped() {
        let out = swift("Kw", json!({"type": "object", "required": ["type", "protocol"], "properties": {"type": {"type": "string"}, "protocol": {"type": "string"}}}));
        assert!(out.contains("    public var `type`: String\n"), "{out}");
        assert!(out.contains("    public var `protocol`: String\n"), "{out}");
        assert!(out.contains("self.`type` = `type`"), "{out}");
    }

    #[test]
    fn snake_case_keys_keep_their_json_names() {
        let out = swift("Seq", json!({"type": "object", "required": ["last_seq"], "properties": {"last_seq": {"type": "integer", "format": "uint64", "minimum": 0}}}));
        assert!(out.contains("    public var lastSeq: Int\n"), "{out}");
        assert!(out.contains("case lastSeq = \"last_seq\""), "{out}");
    }

    #[test]
    fn unknown_shape_is_an_error() {
        let err = emit("Weird", &json!({"type": "object", "required": ["x"], "properties": {"x": {"type": "string", "const": "loose"}}}), &names(&["Weird"])).unwrap_err();
        assert!(err.contains("Weird"), "{err}");
        let err = emit("Weird", &json!({"allOf": [{"$ref": "#/$defs/A"}]}), &names(&["Weird"])).unwrap_err();
        assert!(err.contains("Weird"), "{err}");
    }

    #[test]
    fn every_file_says_it_is_generated() {
        assert!(swift("ChatStatus", json!({"type": "string", "enum": ["idle"]})).starts_with("// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.\n"));
    }
}
