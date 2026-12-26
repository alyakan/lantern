import dnssd
import Foundation
import Network

/// Finding the Mac on the Wi-Fi by Bonjour (`_lantern._tcp`, its TXT record's `id` the start of the Mac's key). Each service
/// found is resolved to an IPv4 address and port through DNS-SD (no connection made), since the rest of the link dials
/// addresses. Where Bonjour can't look (the local network permission was refused) nothing is found, and the phone dials the
/// addresses it kept.
public struct BonjourDiscovery: Discovery {
    let type: String

    public init(type: String = "_lantern._tcp") {
        self.type = type
    }

    public func find(within: Duration) async -> [Found] {
        await Search(type: type).run(within: within)
    }

    public func find(within: Duration, saw: @escaping (Found) -> Void) async {
        let search = Search(type: type)
        search.saw = saw
        _ = await search.run(within: within)
    }
}

private final class Search {
    private let browser: NWBrowser
    private let queue = DispatchQueue(label: "lantern.bonjour")
    private var found: [Found] = []
    private var seen: Set<String> = []
    private var finished = false
    private let type: String
    var saw: ((Found) -> Void)?

    init(type: String) {
        self.type = type
        browser = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: "local."), using: .tcp)
    }

    func run(within: Duration) async -> [Found] {
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            Task { @MainActor in self?.saw(results) }
        }
        browser.start(queue: queue)
        try? await Task.sleep(for: within)
        finished = true
        browser.cancel()
        return found
    }

    private func saw(_ results: Set<NWBrowser.Result>) {
        for result in results {
            guard case let .bonjour(txt) = result.metadata, let id = txt["id"], !id.isEmpty,
                  case let .service(name, type, domain, interface) = result.endpoint,
                  seen.insert("\(name).\(type).\(domain)").inserted
            else { continue }
            let index = interface?.index ?? 0
            Task {
                guard let place = await Resolve.service(name: name, type: type, domain: domain, interface: UInt32(index)) else { return }
                self.resolved(place, id: id)
            }
        }
    }

    private func resolved(_ place: (host: String, port: Int), id: String) {
        guard !finished else { return }
        let f = Found(host: place.host, port: place.port, id: id)
        guard !found.contains(f) else { return }
        found.append(f)
        saw?(f)
    }
}

/// DNS-SD's resolve, then its address lookup: a service's IPv4 address and port.
nonisolated private enum Resolve {
    static func service(name: String, type: String, domain: String, interface: UInt32) async -> (host: String, port: Int)? {
        guard let target = await Lookup<(String, Int)>.run({ ctx, ref in
            DNSServiceResolve(&ref, 0, interface, name, type, domain, { _, _, _, error, _, host, port, _, _, ctx in
                let box = Unmanaged<Lookup<(String, Int)>>.fromOpaque(ctx!).takeUnretainedValue()
                guard error == kDNSServiceErr_NoError, let host else { return box.finish(nil) }
                box.finish((String(cString: host), Int(UInt16(bigEndian: port))))
            }, ctx)
        }) else { return nil }
        let address = await Lookup<String>.run({ ctx, ref in
            DNSServiceGetAddrInfo(&ref, 0, interface, DNSServiceProtocol(kDNSServiceProtocol_IPv4), target.0, { _, _, _, error, _, address, _, ctx in
                let box = Unmanaged<Lookup<String>>.fromOpaque(ctx!).takeUnretainedValue()
                guard error == kDNSServiceErr_NoError, let address, address.pointee.sa_family == sa_family_t(AF_INET) else { return box.finish(nil) }
                var sin = address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
                var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
                inet_ntop(AF_INET, &sin.sin_addr, &text, socklen_t(INET_ADDRSTRLEN))
                box.finish(String(cString: text))
            }, ctx)
        })
        // Without an IPv4 address, the Mac's name (its .local one) still dials.
        let host = address ?? (target.0.hasSuffix(".") ? String(target.0.dropLast()) : target.0)
        return (host, target.1)
    }
}

/// One DNS-SD query on its own queue: the first answer, or nil after two seconds or on an error.
nonisolated private final class Lookup<T: Sendable>: @unchecked Sendable {
    private let queue = DispatchQueue(label: "lantern.dnssd")
    private var ref: DNSServiceRef?
    private var resume: CheckedContinuation<T?, Never>?

    static func run(_ start: @escaping (UnsafeMutableRawPointer, inout DNSServiceRef?) -> DNSServiceErrorType) async -> T? {
        let box = Lookup<T>()
        return await withCheckedContinuation { c in
            box.queue.async {
                box.resume = c
                let ctx = Unmanaged.passRetained(box).toOpaque()
                var ref: DNSServiceRef?
                guard start(ctx, &ref) == kDNSServiceErr_NoError, let ref else {
                    Unmanaged<Lookup<T>>.fromOpaque(ctx).release()
                    return box.finish(nil, release: false)
                }
                box.ref = ref
                DNSServiceSetDispatchQueue(ref, box.queue)
                box.queue.asyncAfter(deadline: .now() + 2) { box.finish(nil) }
            }
        }
    }

    /// On `queue`. Answers once, and lets the query go.
    func finish(_ value: T?, release: Bool = true) {
        guard let c = resume else { return }
        resume = nil
        if let ref { DNSServiceRefDeallocate(ref) }
        ref = nil
        if release { Unmanaged.passUnretained(self).release() }
        c.resume(returning: value)
    }
}
