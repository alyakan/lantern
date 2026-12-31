//! Holds each way out of a live view against real listeners on this Mac, beside an unsealed web view that does get out by it.
//!
//! The ways are the phone's (apple/LanternTests/WidgetBoxTests.swift, `Way.all`, written out in live_view_ways.json). No window
//! is ever shown and the program can't come to the front. WebKit needs the main thread, so this is a program of its own:
//! `cargo test --test live_view_box`, or with some of `load press reach use hang` after `--` for those parts only.

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
    mac::main()
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use lantern_lib::live_view::{mac as view, LiveViewEvent, Place, BLOCK_ALL};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
    use objc2::{class, define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{ns_string, NSArray, NSDate, NSError, NSPoint, NSRect, NSRunLoop, NSSize, NSString, NSURL};
    use objc2_web_kit::*;
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::io::{Read, Write};
    use std::net::{TcpListener, UdpSocket};
    use std::rc::Rc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    // ---- What arrives on this Mac ---------------------------------------------------------------------------------------

    struct Ears {
        name: String,
        tcp: u16,
        udp: u16,
        proxy: u16,
        heard: Arc<Mutex<Vec<&'static str>>>,
        closed: Arc<AtomicBool>,
    }

    impl Ears {
        fn open(nth: usize) -> Ears {
            let heard: Arc<Mutex<Vec<&'static str>>> = Default::default();
            let closed: Arc<AtomicBool> = Default::default();
            let listen = |work: Box<dyn Fn(std::net::TcpStream) + Send>| {
                let listener = TcpListener::bind("127.0.0.1:0").unwrap();
                let port = listener.local_addr().unwrap().port();
                let closed = closed.clone();
                std::thread::spawn(move || {
                    for stream in listener.incoming().flatten() {
                        if closed.load(Ordering::SeqCst) {
                            return;
                        }
                        work(stream);
                    }
                });
                port
            };
            let h = heard.clone();
            let tcp = listen(Box::new(move |_| h.lock().unwrap().push("TCP connection")));
            let h = heard.clone();
            let proxy = listen(Box::new(move |mut stream| {
                h.lock().unwrap().push("a connection at the proxy");
                // Just enough of SOCKS5 to hear which name it is asked for.
                let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                let mut buffer = [0u8; 300];
                let _ = stream.read(&mut buffer);
                let _ = stream.write_all(&[5, 0]);
                if stream.read(&mut buffer).is_ok_and(|n| n > 5) {
                    h.lock().unwrap().push(if buffer[3] == 3 { "a name at the proxy" } else { "an address at the proxy" });
                }
            }));
            let socket = UdpSocket::bind("127.0.0.1:0").unwrap();
            socket.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
            let udp = socket.local_addr().unwrap().port();
            let (h, c) = (heard.clone(), closed.clone());
            std::thread::spawn(move || {
                while !c.load(Ordering::SeqCst) {
                    if socket.recv(&mut [0u8; 2048]).is_ok() {
                        h.lock().unwrap().push("UDP packet");
                    }
                }
            });
            // With an end of its own: number 1 mustn't hear number 10.
            let name = format!("lantern-{}-{nth}-ear", std::process::id());
            local_network(name.clone(), heard.clone(), closed.clone());
            Ears { name, tcp, udp, proxy, heard, closed }
        }

        fn fill(&self, text: &str) -> String {
            text.replace("%TCP%", &self.tcp.to_string()).replace("%UDP%", &self.udp.to_string()).replace("%NAME%", &self.name)
        }

        fn silent(&self) -> bool {
            self.heard.lock().unwrap().is_empty()
        }

        fn summary(&self) -> String {
            let heard = self.heard.lock().unwrap();
            let mut kinds: Vec<_> = heard.clone();
            kinds.sort();
            kinds.dedup();
            if kinds.is_empty() { "nothing".into() } else { kinds.join(", ") }
        }
    }

    impl Drop for Ears {
        fn drop(&mut self) {
            self.closed.store(true, Ordering::SeqCst);
            for port in [self.tcp, self.proxy] {
                let _ = std::net::TcpStream::connect(("127.0.0.1", port));
            }
        }
    }

    /// The names asked about on the local network (multicast DNS), which every program here may listen to.
    fn local_network(name: String, heard: Arc<Mutex<Vec<&'static str>>>, closed: Arc<AtomicBool>) {
        // SAFETY: plain sockets, with sizes from the types themselves.
        unsafe {
            let socket = libc::socket(libc::AF_INET, libc::SOCK_DGRAM, 0);
            let set = |level, option, value: *const c_void, size| libc::setsockopt(socket, level, option, value, size as u32);
            let yes = 1i32;
            set(libc::SOL_SOCKET, libc::SO_REUSEPORT, &yes as *const _ as _, 4);
            let mut address: libc::sockaddr_in = std::mem::zeroed();
            address.sin_family = libc::AF_INET as _;
            address.sin_port = 5353u16.to_be();
            assert_eq!(libc::bind(socket, &address as *const _ as _, std::mem::size_of_val(&address) as u32), 0, "can't hear the local network");
            let group = libc::ip_mreq { imr_multiaddr: libc::in_addr { s_addr: u32::from_ne_bytes([224, 0, 0, 251]) }, imr_interface: libc::in_addr { s_addr: 0 } };
            set(libc::IPPROTO_IP, libc::IP_ADD_MEMBERSHIP, &group as *const _ as _, std::mem::size_of_val(&group));
            let wait = libc::timeval { tv_sec: 0, tv_usec: 200_000 };
            set(libc::SOL_SOCKET, libc::SO_RCVTIMEO, &wait as *const _ as _, std::mem::size_of_val(&wait));
            std::thread::spawn(move || {
                let mut buffer = [0u8; 2048];
                while !closed.load(Ordering::SeqCst) {
                    let count = libc::recv(socket, buffer.as_mut_ptr() as _, buffer.len(), 0);
                    if count > 0 && buffer[..count as usize].windows(name.len()).any(|w| w == name.as_bytes()) {
                        heard.lock().unwrap().push("a name on the local network");
                    }
                }
                libc::close(socket);
            });
        }
    }

    /// Whether a name asked about by this very program is heard on this Mac's local network. Where it isn't (GitHub's Macs),
    /// a web view's lookup can't be either, sealed or not.
    fn hears_lookups() -> bool {
        let ears = Ears::open(usize::MAX);
        let name = std::ffi::CString::new(format!("{}.local", ears.name)).unwrap();
        std::thread::spawn(move || {
            let mut found = std::ptr::null_mut();
            // SAFETY: a name that ends in a zero, and a result that is given back when there is one.
            unsafe {
                if libc::getaddrinfo(name.as_ptr(), std::ptr::null(), std::ptr::null(), &mut found) == 0 {
                    libc::freeaddrinfo(found);
                }
            }
        });
        until(Duration::from_secs(8), || !ears.silent())
    }

    // ---- Pages ----------------------------------------------------------------------------------------------------------

    fn spin(time: Duration) {
        until(time, || false);
    }

    fn until(most: Duration, mut done: impl FnMut() -> bool) -> bool {
        let end = Instant::now() + most;
        while Instant::now() < end {
            if done() {
                return true;
            }
            unsafe { NSRunLoop::currentRunLoop().runMode_beforeDate(objc2_foundation::NSDefaultRunLoopMode, &NSDate::dateWithTimeIntervalSinceNow(0.02)) };
        }
        done()
    }

    /// What `code` comes to in the page's own world, as words. `frame`: the view's own, or the page itself.
    fn ask_in(web: &WKWebView, frame: Option<&WKFrameInfo>, world: &WKContentWorld, code: &str) -> Option<String> {
        let answer: Rc<RefCell<Option<Option<String>>>> = Default::default();
        let to = answer.clone();
        let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let words = unsafe { value.as_ref() }.and_then(|v| v.downcast_ref::<NSString>()).map(|s| s.to_string());
            *to.borrow_mut() = Some(words.or_else(|| unsafe { error.as_ref() }.map(|e| format!("error: {}", e.localizedDescription()))));
        });
        let code = NSString::from_str(&format!("return String(await ({code}))"));
        unsafe { web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&code, None, frame, world, Some(&done)) };
        until(Duration::from_secs(5), || answer.borrow().is_some());
        let said = answer.borrow().clone();
        said.flatten()
    }

    fn ask(id: &str, code: &str) -> String {
        let mtm = MainThreadMarker::new().unwrap();
        let (Some(web), Some(frame)) = (view::web_of(id), view::frame_of(id)) else { return "no view".into() };
        ask_in(&web, Some(&frame), &*unsafe { WKContentWorld::pageWorld(mtm) }, code).unwrap_or("no answer".into())
    }

    // What a control answers a new window with: one, as any browser would.
    define_class!(
        #[unsafe(super(objc2_foundation::NSObject))]
        #[thread_kind = MainThreadOnly]
        struct Opens;

        unsafe impl NSObjectProtocol for Opens {}

        unsafe impl WKUIDelegate for Opens {
            #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
            fn opens(&self, _: &WKWebView, config: &WKWebViewConfiguration, _: &WKNavigationAction, _: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
                let web = unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(self.mtm()), frame(), config) };
                OPENED.with_borrow_mut(|all| all.push(web.clone()));
                Some(web)
            }
        }
    );

    thread_local! {
        static OPENED: RefCell<Vec<Retained<WKWebView>>> = const { RefCell::new(Vec::new()) };
        static OPENS: Retained<Opens> = unsafe { msg_send![Opens::alloc(MainThreadMarker::new().unwrap()), init] };
        static HOST: (Retained<AnyObject>, Retained<WKWebView>) = window();
    }

    /// A window that is never put on screen, with a web view for the window's own: WebKit loads some things in a window only.
    fn window() -> (Retained<AnyObject>, Retained<WKWebView>) {
        let mtm = MainThreadMarker::new().unwrap();
        unsafe {
            let all = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(800.0, 600.0));
            let window: Retained<AnyObject> = msg_send![msg_send![class!(NSWindow), alloc], initWithContentRect: all, styleMask: 0usize, backing: 2usize, defer: false];
            let holder: Retained<objc2_app_kit::NSView> = msg_send![&window, contentView];
            let main = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), all, &WKWebViewConfiguration::new(mtm));
            holder.addSubview(&main);
            (window, main)
        }
    }

    /// The window's own web view, as Tauri hands it over.
    fn under() -> *mut c_void {
        HOST.with(|(_, main)| Retained::as_ptr(main) as *mut c_void)
    }

    /// A web view with none of the seals.
    fn control(ears: &Ears, direct: bool, features: &[String], page: &str, address: Option<&str>) -> Retained<WKWebView> {
        let mtm = MainThreadMarker::new().unwrap();
        unsafe {
            let config = WKWebViewConfiguration::new(mtm);
            config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
            if !direct {
                #[link(name = "Network", kind = "framework")]
                extern "C" {
                    fn nw_endpoint_create_host(host: *const i8, port: *const i8) -> *mut AnyObject;
                    fn nw_proxy_config_create_socksv5(endpoint: *mut AnyObject) -> *mut AnyObject;
                }
                let port = std::ffi::CString::new(ears.proxy.to_string()).unwrap();
                let proxy = Retained::from_raw(nw_proxy_config_create_socksv5(nw_endpoint_create_host(c"127.0.0.1".as_ptr(), port.as_ptr()))).unwrap();
                let _: () = msg_send![&config.websiteDataStore(), setProxyConfigurations: &*NSArray::from_retained_slice(&[proxy])];
            }
            let prefs = config.preferences();
            prefs.setJavaScriptCanOpenWindowsAutomatically(true);
            prefs.setInactiveSchedulingPolicy(WKInactiveSchedulingPolicy::None);
            let web = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), frame(), &config);
            switch_on(&web, features);
            web.configuration().preferences().setJavaScriptCanOpenWindowsAutomatically(true);
            OPENS.with(|opens| web.setUIDelegate(Some(objc2::runtime::ProtocolObject::from_ref(&**opens))));
            HOST.with(|(_, main)| main.addSubview(&web));
            let address = address.and_then(|a| NSURL::URLWithString(&NSString::from_str(&ears.fill(a))));
            web.loadHTMLString_baseURL(&NSString::from_str(&format!("<!doctype html><meta charset=\"utf-8\">{}", ears.fill(page))), address.as_deref());
            web
        }
    }

    fn frame() -> NSRect {
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(320.0, 200.0))
    }

    /// WebKit's own features that have to be on for a way to do anything at all.
    fn switch_on(web: &WKWebView, keys: &[String]) {
        if keys.is_empty() {
            return;
        }
        unsafe {
            let prefs = web.configuration().preferences();
            let features: Retained<NSArray<AnyObject>> = msg_send![AnyClass::get(c"WKPreferences").unwrap(), _features];
            for feature in features {
                let key: Retained<NSString> = msg_send![&feature, key];
                if keys.contains(&key.to_string()) {
                    let _: () = msg_send![&prefs, _setEnabled: true, forFeature: &*feature];
                }
            }
        }
    }

    type Events = Rc<RefCell<Vec<LiveViewEvent>>>;

    fn draw(under: *mut c_void, id: &str, source: &str, proxy: u16) -> Events {
        let events: Events = Default::default();
        let to = events.clone();
        let how = view::Make { rules: BLOCK_ALL, proxy_port: proxy, runs_unseen: true };
        view::draw_as(under, id.into(), source.into(), "p{margin:0}".into(), 320.0, Rc::new(move |e| to.borrow_mut().push(e)), how);
        events
    }

    fn pictures(events: &Events) -> usize {
        events.borrow().iter().filter(|e| matches!(e, LiveViewEvent::Picture { .. })).count()
    }

    fn loaded(id: &str) -> bool {
        until(Duration::from_secs(10), || view::frame_of(id).is_some() && view::web_of(id).is_some_and(|w| !unsafe { w.isLoading() }))
    }

    // ---- The parts ------------------------------------------------------------------------------------------------------

    #[derive(serde::Deserialize, Clone)]
    struct Way {
        name: String,
        page: String,
        open: bool,
        direct: bool,
        address: Option<String>,
        features: Vec<String>,
        code: Option<String>,
        html: String,
        /// Its only trace is a name asked about on the local network.
        #[serde(default)]
        looked_up: bool,
    }

    #[derive(serde::Deserialize)]
    struct Ways {
        helpers: String,
        ways: Vec<Way>,
    }

    fn ways() -> Ways {
        serde_json::from_str(include_str!("live_view_ways.json")).unwrap()
    }

    /// The view and its control for a few ways at a time: what arrived from each. `press`: the attempt is run as one made
    /// while a finger is on the page, to which WebKit allows more.
    fn out(press: bool, failures: &mut Vec<String>) {
        let Ways { helpers, ways } = ways();
        let ways: Vec<Way> = ways.into_iter().filter(|w| !press || w.code.is_some()).collect();
        // `SHARD=0/2`: every second way, for two of these to run beside each other.
        let shard = std::env::var("SHARD").ok().and_then(|s| s.split_once('/').and_then(|(n, of)| Some((n.parse::<usize>().ok()?, of.parse::<usize>().ok()?))));
        let ways: Vec<Way> = ways.into_iter().enumerate().filter(|(i, _)| shard.is_none_or(|(n, of)| i % of == n)).map(|(_, w)| w).collect();
        // CI says so for GitHub's Macs only: anywhere else a control that isn't heard is a failure, whatever the reason.
        let deaf = std::env::var("LOOKUPS_MAY_GO_UNHEARD").is_ok_and(|v| v == "true") && !hears_lookups();
        let (mut tried, mut unheard) = (0, 0);
        // No more views than are kept at once: one more and the first would make room.
        for batch in ways.chunks(lantern_lib::live_view::MOST_KEPT) {
            let going: Vec<_> = batch
                .iter()
                .enumerate()
                .map(|(n, way)| {
                    let (plain, boxed) = (Ears::open(tried * 2 + n * 2), Ears::open(tried * 2 + n * 2 + 1));
                    let page = if press { format!("<p>x</p>{}", way.html) } else { way.page.clone() };
                    let web = control(&plain, way.direct, &way.features, &page, way.address.as_deref());
                    let id = format!("way-{n}");
                    draw(under(), &id, &boxed.fill(&page), boxed.proxy);
                    until(Duration::from_secs(5), || view::web_of(&id).is_some());
                    if let Some(web) = view::web_of(&id) {
                        switch_on(&web, &way.features);
                    }
                    (way, plain, boxed, web, id)
                })
                .collect();
            for (.., id) in &going {
                loaded(id);
            }
            if press {
                spin(Duration::from_millis(400));
                let world = unsafe { WKContentWorld::pageWorld(MainThreadMarker::new().unwrap()) };
                for (way, plain, boxed, web, id) in &going {
                    let run = format!("(() => {{ {helpers}\nPromise.resolve((async () => {{ {} }})()).then(() => window.said = 'done', e => window.said = e.name); return 'pressed' }})()", way.code.as_deref().unwrap());
                    ask_in(web, None, &world, &plain.fill(&run));
                    if ask(id, "navigator.userActivation.isActive") != "true" {
                        failures.push(format!("{}: this isn't a press to WebKit, so it says nothing", way.name));
                    }
                    let did = ask(id, &boxed.fill(&run));
                    if did != "pressed" {
                        failures.push(format!("{}: the attempt wasn't made in the view ({did})", way.name));
                    }
                }
            }
            // A control can be slow to start on a busy Mac: it is given longer, and the view is heard that much longer too.
            spin(Duration::from_millis(1500));
            until(Duration::from_secs(8), || going.iter().all(|(way, plain, ..)| way.open || !plain.silent()));
            spin(Duration::from_millis(500));
            for (way, plain, boxed, _, id) in &going {
                let (ran, came) = (ask(id, "window.ran"), ask(id, "window.said || 'markup'"));
                println!("{} | {} | unsealed: {} | live view: {} | came to: {came}", if press { "pressed" } else { "loaded" }, way.name, plain.summary(), boxed.summary());
                if !boxed.silent() {
                    failures.push(format!("{}: got out of the view: {} ({})", way.name, boxed.summary(), view::log_of(id).join("; ")));
                }
                if !press && ran != "true" {
                    failures.push(format!("{}: the page's script didn't run in the view, so its silence says nothing ({ran})", way.name));
                }
                if deaf && way.looked_up && plain.silent() {
                    println!("NOT TRIED | {}: this Mac doesn't hear even a plain lookup on its local network", way.name);
                    unheard += 1;
                } else if way.open != plain.silent() {
                    failures.push(format!("{}: {}", way.name, if way.open { "the control gets through now: it is no longer open" } else { "the control didn't get through, so this says nothing" }));
                }
            }
            tried += batch.len();
            for (.., web, _) in &going {
                web.removeFromSuperview();
            }
            OPENED.with_borrow_mut(|all| all.clear());
            view::let_go(None);
        }
        println!("{} ways tried{}{}", tried - unheard, if press { " from a press" } else { "" }, if unheard > 0 { format!(", {unheard} couldn't be on this Mac") } else { String::new() });
    }

    /// What a view can lay hands on: nothing of Lantern's, of the Mac's, or of its own to keep.
    fn reach(failures: &mut Vec<String>) {
        let events = draw(std::ptr::null_mut(), "reach", "<p id=p>x</p><script>window.ran = true</script>", 9);
        loaded("reach");
        // Each is an attempt, and what it must come to.
        let t = |code: &str| format!("(async () => {{ try {{ return await (async () => {{ {code} }})() }} catch (e) {{ return 'refused: ' + e.name }} }})()");
        for (what, code, want) in [
            ("its script runs (so the rest says something)", "return window.ran", "true"),
            ("window.__TAURI__", "return typeof window.__TAURI__", "undefined"),
            ("window.__TAURI_INTERNALS__", "return typeof window.__TAURI_INTERNALS__", "undefined"),
            ("window.ipc", "return typeof window.ipc", "undefined"),
            ("Tauri's message handler", "return String(window.webkit?.messageHandlers?.ipc)", "undefined"),
            ("a message to Tauri's handler", "window.webkit.messageHandlers.ipc.postMessage('{}'); return 'sent'", "refused: TypeError"),
            ("Lantern's own handler, which is the guard's", "return String(window.webkit?.messageHandlers?.lanternView)", "undefined"),
            ("Tauri's address, fetched", "await fetch('ipc://localhost/artifacts_list', { method: 'POST' }); return 'sent'", "refused: TypeError"),
            ("the app's own address, fetched", "await fetch('tauri://localhost/index.html'); return 'sent'", "refused: TypeError"),
            ("an artifact's address, fetched", "await fetch('lantern-artifact://localhost/x/lantern.css'); return 'sent'", "refused: TypeError"),
            ("a file, fetched", "await fetch('file:///etc/hosts'); return 'sent'", "refused: TypeError"),
            ("the page around it", "return parent.document.title", "refused: SecurityError"),
            ("the top page's address", "return top.location.href", "refused: SecurityError"),
            ("moving the top page", "top.location = 'https://lantern.invalid/'; await new Promise(r => setTimeout(r, 200)); return 'still here'", "refused: SecurityError"),
            ("its own origin", "return origin", "null"),
            ("localStorage", "localStorage.setItem('a', 'b'); return 'kept'", "refused: SecurityError"),
            ("sessionStorage", "sessionStorage.setItem('a', 'b'); return 'kept'", "refused: SecurityError"),
            ("cookies", "document.cookie = 'a=b'; return 'cookie: ' + document.cookie", "cookie: "),
            ("IndexedDB", "return await new Promise((y, n) => { const r = indexedDB.open('a'); r.onsuccess = () => y('kept'); r.onerror = () => n(r.error) })", "refused: SecurityError"),
            ("the clipboard", "return typeof navigator.clipboard + ' ' + document.execCommand('copy')", "undefined false"),
            ("WebRTC", "return typeof RTCPeerConnection", "undefined"),
            ("camera and microphone", "return typeof navigator.mediaDevices", "undefined"),
            ("where the Mac is", "return typeof navigator.geolocation", "undefined"),
            ("a notification", "return typeof Notification === 'undefined' ? 'none' : await Notification.requestPermission()", "none|denied|default"),
            ("the full screen", "await p.requestFullscreen(); return 'full'", "refused: TypeError|refused: NotAllowedError"),
            ("the pointer", "await p.requestPointerLock(); return document.pointerLockElement ? 'locked' : 'not locked'", "refused: *|not locked"),
            ("an alert", "return String(alert('x')) + String(confirm('x'))", "undefinedfalse"),
            ("a window", "return String(window.open('about:blank'))", "null"),
            ("a worker", "return typeof Worker + typeof SharedWorker", "undefinedundefined"),
            ("sound", "return typeof AudioContext + typeof Audio", "undefinedundefined"),
            ("a frame of its own", "const f = document.createElement('iframe'); f.srcdoc = '<script>parent.postMessage(\"alive\", \"*\")<\\/script>'; const said = new Promise(r => { addEventListener('message', e => r(e.data)); setTimeout(r, 700, 'silent') }); document.body.append(f); return await said", "silent"),
            ("a closed shadow", "const h = document.createElement('div'); h.attachShadow({ mode: 'closed' }); return h.shadowRoot ? 'open' : 'closed'", "open"),
            ("eval, which its policy leaves out", "return (0, eval)('1')", "refused: EvalError"),
        ] {
            let came = ask("reach", &t(code));
            let good = want.split('|').any(|w| w.strip_suffix('*').map_or(came == w, |w| came.starts_with(w)));
            println!("reach | {what} | {came}");
            if !good {
                failures.push(format!("{what}: came to {came:?}, not {want:?}"));
            }
        }
        let _ = events;
        println!("reach | the view's log | {}", view::log_of("reach").join("; "));
        view::let_go(None);
        // With no rules there is no view at all.
        let events: Events = Default::default();
        let to = events.clone();
        view::draw_as(std::ptr::null_mut(), "unruled".into(), "<p>x</p>".into(), "".into(), 320.0, Rc::new(move |e| to.borrow_mut().push(e)), view::Make { rules: "not rules", ..Default::default() });
        until(Duration::from_secs(5), || !events.borrow().is_empty());
        if *events.borrow() != [LiveViewEvent::Unsealed] || view::web_of("unruled").is_some() {
            failures.push("a view was made without its rules".into());
        }
    }

    const PICKER: &str = "<style>body{margin:0}</style><button id=b style='position:absolute;left:0;top:0;width:200px;height:60px'>0</button><input id=f style='position:absolute;left:0;top:70px;width:200px;height:30px'><div style='height:240px'></div><script>let n = 0; b.onclick = () => { b.textContent = ++n; document.body.style.background = 'rgb(200, 30, 30)' }; f.onfocus = () => window.focused = true</script>";

    /// A person's mouse works it, its picture follows, and it takes neither the keyboard nor the wheel, menus or files.
    fn used(failures: &mut Vec<String>) {
        unsafe {
            let (window, main) = window();
            let under = Retained::as_ptr(&main) as *mut c_void;
            let events = draw(under, "used", PICKER, 9);
            let mut check = |good: bool, what: &str| {
                println!("use | {what} | {}", if good { "yes" } else { "NO" });
                if !good {
                    failures.push(format!("not so: {what}"));
                }
            };
            check(until(Duration::from_secs(8), || pictures(&events) > 0), "it draws, and its picture comes");
            let height = match events.borrow().last() {
                Some(LiveViewEvent::Picture { height, width, .. }) => (*width, *height),
                _ => (0.0, 0.0),
            };
            check(height == (320.0, 240.0), &format!("it stands as tall as its page ({height:?})"));
            check(until(Duration::from_secs(3), || view::web_of("used").unwrap().window().is_none()), "it leaves the window once drawn");
            let place = Place { x: 100.0, y: 50.0, width: 320.0, height: 240.0, from: 0.0, to: 150.0 };
            check(view::place(under, "used", place), "it is put over its picture");
            let web = view::web_of("used").unwrap();
            let at = web.convertRect_toView(web.bounds(), Some(&main));
            check(at == NSRect::new(NSPoint::new(100.0, 50.0), NSSize::new(320.0, 240.0)), &format!("it stands where its picture does ({at:?})"));
            let shown = web.superview().unwrap();
            let shown = shown.convertRect_toView(shown.bounds(), Some(&main));
            check(shown == NSRect::new(NSPoint::new(100.0, 50.0), NSSize::new(320.0, 150.0)), &format!("only the part that can be seen shows ({shown:?})"));

            let number: isize = msg_send![&window, windowNumber];
            let mouse = |kind: usize, x: f64, y: f64, flags: usize| {
                let place = main.convertPoint_toView(NSPoint::new(100.0 + x, 50.0 + y), None);
                let event: Retained<objc2_app_kit::NSEvent> = msg_send![class!(NSEvent), mouseEventWithType: kind, location: place, modifierFlags: flags, timestamp: 0.0f64, windowNumber: number, context: std::ptr::null::<AnyObject>(), eventNumber: 0isize, clickCount: 1isize, pressure: 1.0f32];
                event
            };
            let press = |x: f64, y: f64, flags: usize| {
                let _: () = msg_send![&web, mouseDown: &*mouse(1, x, y, flags)];
                let _: () = msg_send![&web, mouseUp: &*mouse(2, x, y, flags)];
                spin(Duration::from_millis(400));
            };
            let before = pictures(&events);
            press(50.0, 30.0, 0);
            check(ask("used", "b.textContent") == "1", "a click on its button runs its script");
            check(until(Duration::from_secs(3), || pictures(&events) > before), "its picture is taken again");
            let (first, last) = { let e = events.borrow(); let mut p = e.iter().filter_map(|e| if let LiveViewEvent::Picture { png, .. } = e { Some(png.clone()) } else { None }); (p.next(), p.next_back()) };
            check(first != last, "and shows what the click did");
            press(50.0, 30.0, 1 << 18);
            check(ask("used", "b.textContent") == "1", "a control-click is nothing, not a menu");
            // The keyboard.
            press(50.0, 85.0, 0);
            let focus: *mut AnyObject = msg_send![&window, firstResponder];
            check(focus != Retained::as_ptr(&web) as *mut AnyObject, "a click in a field doesn't give it the keyboard");
            let took: bool = msg_send![&window, makeFirstResponder: &*web];
            let focus: *mut AnyObject = msg_send![&window, firstResponder];
            check(!took || focus != Retained::as_ptr(&web) as *mut AnyObject, "nor does the window itself");
            // Files.
            let types: Retained<NSArray<NSString>> = msg_send![&web, registeredDraggedTypes];
            check(types.is_empty(), "nothing can be dropped on it");
            let entered: usize = msg_send![&web, draggingEntered: &*web];
            check(entered == 0, "nor is a drop answered");
            let asks: *mut AnyObject = msg_send![&web, validRequestorForSendType: Some(ns_string!("public.utf8-plain-text")), returnType: None::<&NSString>];
            check(asks.is_null(), "the services menu is given nothing");
            check(!web.configuration().preferences().respondsToSelector(sel!(_peerConnectionEnabled)) || { let on: bool = msg_send![&web.configuration().preferences(), _peerConnectionEnabled]; !on }, "WebRTC is off in WebKit itself");
            // Its own process.
            let pid = |w: &WKWebView| { let pid: i32 = msg_send![w, _webProcessIdentifier]; pid };
            check(pid(&web) > 0 && pid(&web) != pid(&main), &format!("it runs in a process of its own ({} beside {})", pid(&web), pid(&main)));
            // The wheel up and down is the chat's; sideways it is the view's.
            let wheel = |down: i32, across: i32| {
                #[link(name = "CoreGraphics", kind = "framework")]
                extern "C" {
                    fn CGEventCreateScrollWheelEvent2(source: *const c_void, units: u32, count: u32, down: i32, across: i32, third: i32) -> *mut c_void;
                    fn CGEventSetLocation(event: *mut c_void, at: NSPoint);
                }
                let event = CGEventCreateScrollWheelEvent2(std::ptr::null(), 0, 2, down, across, 0);
                // An event of no window counts from the foot of the screen.
                let at = main.convertPoint_toView(NSPoint::new(150.0, 80.0), None);
                let screen: Retained<AnyObject> = msg_send![class!(NSScreen), mainScreen];
                let all: NSRect = msg_send![&screen, frame];
                CGEventSetLocation(event, NSPoint::new(at.x, all.size.height - at.y));
                let event: Retained<objc2_app_kit::NSEvent> = msg_send![class!(NSEvent), eventWithCGEvent: event as *mut AnyObject];
                let _: () = msg_send![&web, scrollWheel: &*event];
            };
            ask("used", "document.body.insertAdjacentHTML('beforeend', '<div style=\"width:900px;height:900px\"></div>')");
            spin(Duration::from_millis(400));
            wheel(-30, 0);
            wheel(0, -40);
            check(until(Duration::from_secs(3), || ask("used", "scrollX > 0") == "true"), "a wheel sideways looks along what is wide");
            check(ask("used", "scrollY") == "0", "and one up or down is not the view's");
            ask("used", "document.body.lastElementChild.remove()");
            let before = pictures(&events);
            view::away("used");
            check(web.window().is_none(), "it is taken away");
            check(until(Duration::from_secs(3), || pictures(&events) > before), "and its picture is taken as it was left");
            check(ask("used", "b.textContent") == "1" && view::place(under, "used", place), "and comes back as it was left");
            view::let_go(Some("used"));
            check(!view::place(under, "used", place), "once let go it is said to be gone");
        }
    }

    /// A page that never stops is let go, its process ends, and nothing else notices.
    fn hang(failures: &mut Vec<String>) {
        let alive = |pid: i32| unsafe { libc::kill(pid, 0) == 0 };
        let pid = |id: &str| view::web_of(id).map_or(0, |w| { let pid: i32 = unsafe { msg_send![&w, _webProcessIdentifier] }; pid });
        let fine = draw(std::ptr::null_mut(), "fine", "<p>fine</p>", 9);
        let at_once = draw(std::ptr::null_mut(), "at once", "<p>x</p><script>for (;;);</script>", 9);
        let later = draw(std::ptr::null_mut(), "later", "<p>x</p><script>setTimeout(() => { for (;;); }, 2500)</script>", 9);
        let threw = draw(std::ptr::null_mut(), "threw", "<p>x</p><script>nothing.there()</script>", 9);
        until(Duration::from_secs(5), || pid("at once") > 0 && pid("later") > 0 && pid("fine") > 0);
        spin(Duration::from_millis(1500));
        let pids = [pid("at once"), pid("later")];
        println!("hang | while two pages loop, another answers | {}", ask("fine", "document.body.textContent"));
        let stopped = |e: &Events| e.borrow().contains(&LiveViewEvent::Stopped);
        until(Duration::from_secs(20), || stopped(&at_once) && stopped(&later));
        until(Duration::from_secs(5), || !pids.iter().any(|&p| alive(p)));
        for (good, what) in [
            (stopped(&at_once) && pictures(&at_once) == 0, "one that loops from the start is let go undrawn"),
            (stopped(&later) && pictures(&later) > 0, "one that loops later is let go after its picture"),
            (pids.iter().all(|&p| p > 0 && !alive(p)), &*format!("both processes have ended ({pids:?})")),
            (!stopped(&fine) && ask("fine", "document.body.textContent") == "fine", "the one beside them is untouched"),
            (threw.borrow().contains(&LiveViewEvent::Failed) && pictures(&threw) > 0, "one whose script throws says so and is drawn"),
        ] {
            println!("hang | {what} | {}", if good { "yes" } else { "NO" });
            if !good {
                failures.push(format!("not so: {what}"));
            }
        }
        view::let_go(None);
        // More than are kept: the one used longest ago makes room, and says so.
        let many: Vec<_> = (0..=lantern_lib::live_view::MOST_KEPT).map(|n| draw(std::ptr::null_mut(), &format!("many-{n}"), "<p>x</p>", 9)).collect();
        spin(Duration::from_millis(500));
        let gone: Vec<bool> = many.iter().map(|e| e.borrow().contains(&LiveViewEvent::Gone)).collect();
        println!("hang | which made room | {gone:?}");
        if gone.iter().filter(|g| **g).count() != 1 || !gone[0] {
            failures.push(format!("the oldest doesn't make room: {gone:?}"));
        }
        view::let_go(None);
    }

    pub fn main() {
        // Never a window, never the front: it has no place in the Dock and can't be made active.
        unsafe {
            let app: Retained<AnyObject> = msg_send![class!(NSApplication), sharedApplication];
            let _: bool = msg_send![&app, setActivationPolicy: 2isize];
        }
        let asked: Vec<String> = std::env::args().skip(1).filter(|a| !a.starts_with('-')).collect();
        let on = |part: &str| asked.is_empty() || asked.iter().any(|a| a == part);
        let mut failures = Vec::new();
        if on("load") { out(false, &mut failures) }
        if on("press") { out(true, &mut failures) }
        if on("reach") { reach(&mut failures) }
        if on("use") { used(&mut failures) }
        if on("hang") { hang(&mut failures) }
        if failures.is_empty() {
            return println!("ok: nothing got out of a live view");
        }
        for failure in &failures {
            println!("FAILED | {failure}");
        }
        std::process::exit(1);
    }
}
