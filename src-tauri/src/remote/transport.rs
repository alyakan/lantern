//! What carries a paired phone's frames: the Wi-Fi now (a WebSocket, found by Bonjour), a relay or a tailnet later.
//! A transport only moves frames, each one already sealed by the secure channel (see secure.rs): it can't read them,
//! and the gateway doesn't care which transport a phone came in on. Each connection is a `Link`: frames in and out.

use futures_util::{SinkExt, StreamExt};
use std::sync::atomic::Ordering;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;

/// The biggest frame a transport takes: one Noise message (see secure.rs). Anything bigger ends the connection before
/// it is held in memory.
pub const MAX_FRAME: usize = 65535;
/// How many frames may wait to go out to a phone before it counts as too slow (the gateway then drops it, and the phone
/// catches up when it connects again).
pub const OUTBOX: usize = 256;

/// How many connections may be in their WebSocket upgrade at once, and for how long each.
pub const UPGRADES: usize = 16;
pub const UPGRADE_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// One connection: frames from the phone, and where frames for it go. Dropping `to_peer` closes it.
pub struct Link {
    pub to_peer: mpsc::Sender<Vec<u8>>,
    pub from_peer: mpsc::Receiver<Vec<u8>>,
    /// Who is on the other end, for logs (an address).
    pub peer: String,
}

/// Two ends of a connection in memory: what the gateway's tests use as a phone.
pub fn link_pair() -> (Link, Link) {
    let (a_tx, a_rx) = mpsc::channel(OUTBOX);
    let (b_tx, b_rx) = mpsc::channel(OUTBOX);
    (Link { to_peer: a_tx, from_peer: b_rx, peer: "memory:a".into() }, Link { to_peer: b_tx, from_peer: a_rx, peer: "memory:b".into() })
}

fn ws_config() -> WebSocketConfig {
    let mut c = WebSocketConfig::default();
    c.max_message_size = Some(MAX_FRAME);
    c.max_frame_size = Some(MAX_FRAME);
    c
}

/// Moves frames between a WebSocket and a Link until either side closes. Only binary messages are frames; text, and
/// anything bigger than MAX_FRAME, ends the connection.
fn pump<S>(ws: tokio_tungstenite::WebSocketStream<S>, peer: String) -> Link
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let (mut sink, mut stream) = ws.split();
    let (to_peer, mut outbox) = mpsc::channel::<Vec<u8>>(OUTBOX);
    let (inbox, from_peer) = mpsc::channel::<Vec<u8>>(OUTBOX);
    tokio::spawn(async move {
        while let Some(frame) = outbox.recv().await {
            if sink.send(Message::Binary(frame.into())).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });
    tokio::spawn(async move {
        while let Some(Ok(msg)) = stream.next().await {
            match msg {
                Message::Binary(b) if b.len() <= MAX_FRAME => {
                    if inbox.send(b.to_vec()).await.is_err() {
                        break;
                    }
                }
                Message::Ping(_) | Message::Pong(_) => {}
                _ => break,
            }
        }
    });
    Link { to_peer, from_peer, peer }
}

/// Listens for phones on the Wi-Fi at `port`, handing each connection to `on_link`. Ends when the returned handle is
/// aborted (the gateway stops it when Remote control is turned off).
pub async fn serve_lan(port: u16, on_link: impl Fn(Link) + Send + Sync + 'static) -> Result<(tokio::task::JoinHandle<()>, u16), String> {
    let listener = TcpListener::bind(("0.0.0.0", port)).await.map_err(|e| format!("Couldn't listen for phones on port {port}: {e}"))?;
    let bound = listener.local_addr().map_err(|e| e.to_string())?.port();
    let on_link = std::sync::Arc::new(on_link);
    // Each connection's WebSocket upgrade runs on its own, at most UPGRADES at once: one that never finishes can't hold
    // up the next phone.
    let upgrades = std::sync::Arc::new(tokio::sync::Semaphore::new(UPGRADES));
    let task = tokio::spawn(async move {
        loop {
            let Ok((tcp, addr)) = listener.accept().await else {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                continue;
            };
            let Ok(permit) = upgrades.clone().try_acquire_owned() else { continue };
            let on_link = on_link.clone();
            tokio::spawn(async move {
                let _ = tcp.set_nodelay(true);
                if let Ok(Ok(ws)) = tokio::time::timeout(UPGRADE_WAIT, tokio_tungstenite::accept_async_with_config(tcp, Some(ws_config()))).await {
                    on_link(pump(ws, addr.to_string()));
                }
                drop(permit);
            });
        }
    });
    Ok((task, bound))
}

/// What strangers may cost on the public way.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Connections not yet in: the most still in their upgrade, the most in their handshake (the oldest of either makes room
    /// for a new one), and the most of one address in its handshake (a further one is turned away).
    pub unfinished: usize,
    pub unfinished_per_address: usize,
    /// New connections in `window`, in all and from one address.
    pub per_window: usize,
    pub per_window_per_address: usize,
    pub window: std::time::Duration,
    pub upgrade_wait: std::time::Duration,
    pub handshake_wait: std::time::Duration,
    /// Before a connection is in: the most read from its socket, and the biggest frame taken.
    pub budget: usize,
    pub frame: usize,
}

pub const PUBLIC: Limits = Limits {
    unfinished: 8,
    unfinished_per_address: 2,
    per_window: 60,
    per_window_per_address: 20,
    window: std::time::Duration::from_secs(60),
    upgrade_wait: std::time::Duration::from_secs(5),
    handshake_wait: std::time::Duration::from_secs(8),
    budget: 8 * 1024,
    frame: 2 * 1024,
};

/// Who is knocking on the public way now, and who has lately.
struct Doorway {
    limits: Limits,
    seen: std::sync::Mutex<Seen>,
}

#[derive(Default)]
struct Seen {
    /// Accepted and their request not in yet; let through it and not yet in. Both oldest first.
    knocking: std::collections::VecDeque<Unfinished>,
    waiting: std::collections::VecDeque<Unfinished>,
    /// The new ones of the last `window`, with where each came from.
    lately: std::collections::VecDeque<(tokio::time::Instant, Option<String>)>,
    next: u64,
}

struct Unfinished {
    id: u64,
    address: Option<String>,
    /// Told when its place is wanted for another.
    out: std::sync::Arc<tokio::sync::Notify>,
}

/// One unfinished connection's place, given back when dropped.
struct Place {
    door: std::sync::Arc<Doorway>,
    id: u64,
    out: std::sync::Arc<tokio::sync::Notify>,
}

/// Lets the oldest go when there is no room for one more.
fn make_room(list: &mut std::collections::VecDeque<Unfinished>, most: usize) {
    while list.len() >= most {
        let Some(oldest) = list.pop_front() else { return };
        oldest.out.notify_one();
    }
}

impl Place {
    /// A place for a connection just accepted. Nothing is known of it yet.
    fn take(door: &std::sync::Arc<Doorway>) -> Place {
        let out = std::sync::Arc::new(tokio::sync::Notify::new());
        let mut seen = door.seen.lock().unwrap();
        make_room(&mut seen.knocking, door.limits.unfinished);
        seen.next += 1;
        let id = seen.next;
        seen.knocking.push_back(Unfinished { id, address: None, out: out.clone() });
        Place { door: door.clone(), id, out }
    }

    /// Its request is in: whether it may go on, given where it says it is from. One turned away isn't counted among the new
    /// ones and lets nobody else go, so an address over its own cap costs the others nothing.
    fn admit(&mut self, from: Option<String>) -> bool {
        let limits = self.door.limits;
        let mut seen = self.door.seen.lock().unwrap();
        let now = tokio::time::Instant::now();
        while seen.lately.front().is_some_and(|(at, _)| now.duration_since(*at) >= limits.window) {
            seen.lately.pop_front();
        }
        // Gone already: its place was wanted while its request was on the way.
        let Some(mut me) = seen.knocking.iter().position(|u| u.id == self.id).and_then(|i| seen.knocking.remove(i)) else { return false };
        let its_own = from.as_ref().is_none_or(|a| {
            seen.waiting.iter().filter(|u| u.address.as_ref() == Some(a)).count() < limits.unfinished_per_address && seen.lately.iter().filter(|(_, b)| b.as_ref() == Some(a)).count() < limits.per_window_per_address
        });
        if !its_own || seen.lately.len() >= limits.per_window {
            return false;
        }
        seen.lately.push_back((now, from.clone()));
        make_room(&mut seen.waiting, limits.unfinished);
        me.address = from;
        seen.waiting.push_back(me);
        true
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut seen = self.door.seen.lock().unwrap();
        seen.knocking.retain(|u| u.id != self.id);
        seen.waiting.retain(|u| u.id != self.id);
    }
}

/// The address a connection is counted under, from what Tailscale's proxy says of it (it overwrites anything the other end
/// put there). A whole IPv6 /64 is one, as one machine can have all of it.
fn counted_as(forwarded_for: &str) -> Option<String> {
    let ip: std::net::IpAddr = forwarded_for.rsplit(',').next()?.trim().parse().ok()?;
    Some(match ip.to_canonical() {
        std::net::IpAddr::V4(v4) => v4.to_string(),
        std::net::IpAddr::V6(v6) => {
            let s = v6.segments();
            format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
        }
    })
}

/// How much more may be read from a socket (usize::MAX: no limit, the connection is in).
type Left = std::sync::Arc<std::sync::atomic::AtomicUsize>;

/// A socket that gives up no more than `left`, so a stranger can't have the Mac read, or hold, more than a handshake needs.
struct Metered {
    tcp: TcpStream,
    left: Left,
}

impl tokio::io::AsyncRead for Metered {
    fn poll_read(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>, buf: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<std::io::Result<()>> {
        use std::task::Poll;
        let left = self.left.load(Ordering::SeqCst);
        if left == usize::MAX {
            return std::pin::Pin::new(&mut self.tcp).poll_read(cx, buf);
        }
        if left == 0 {
            return Poll::Ready(Err(std::io::Error::other("more than a handshake needs")));
        }
        let mut chunk = [0u8; 1024];
        let n = left.min(buf.remaining()).min(chunk.len());
        let mut small = tokio::io::ReadBuf::new(&mut chunk[..n]);
        match std::pin::Pin::new(&mut self.tcp).poll_read(cx, &mut small) {
            Poll::Ready(Ok(())) => {
                let got = small.filled();
                buf.put_slice(got);
                // Not if it was let in meanwhile.
                let _ = self.left.compare_exchange(left, left - got.len(), Ordering::SeqCst, Ordering::SeqCst);
                Poll::Ready(Ok(()))
            }
            other => other,
        }
    }
}

impl tokio::io::AsyncWrite for Metered {
    fn poll_write(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>, buf: &[u8]) -> std::task::Poll<std::io::Result<usize>> {
        std::pin::Pin::new(&mut self.tcp).poll_write(cx, buf)
    }
    fn poll_flush(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.tcp).poll_flush(cx)
    }
    fn poll_shutdown(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.tcp).poll_shutdown(cx)
    }
}

/// Held by a public connection until it is in.
pub struct Gate {
    /// How long it has for its handshake.
    pub wait: std::time::Duration,
    left: Left,
    _place: Place,
}

impl Gate {
    /// The connection is a paired phone's: its place is freed and its frames may be as big as any.
    pub fn open(self) {
        self.left.store(usize::MAX, Ordering::SeqCst);
    }
}

/// How long what is still going out to a public connection has, once nothing more is wanted of it.
const LAST_SEND: std::time::Duration = std::time::Duration::from_secs(5);

/// `pump` for a stranger: the socket is closed as soon as the gateway lets go of the link, or its place is wanted (`out`),
/// whether or not the other end says
/// anything more, and until the connection is in no frame is bigger than `frame`.
fn pump_public(ws: tokio_tungstenite::WebSocketStream<Metered>, peer: String, left: Left, frame: usize, out: std::sync::Arc<tokio::sync::Notify>) -> Link {
    let (mut sink, mut stream) = ws.split();
    let (to_peer, mut outbox) = mpsc::channel::<Vec<u8>>(OUTBOX);
    let (inbox, from_peer) = mpsc::channel::<Vec<u8>>(OUTBOX);
    let mut sending = tokio::spawn(async move {
        while let Some(frame) = outbox.recv().await {
            if sink.send(Message::Binary(frame.into())).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });
    tokio::spawn(async move {
        loop {
            let msg = tokio::select! {
                m = stream.next() => m,
                _ = inbox.closed() => None,
                _ = out.notified() => None,
            };
            let most = if left.load(Ordering::SeqCst) == usize::MAX { MAX_FRAME } else { frame };
            match msg {
                Some(Ok(Message::Binary(b))) if b.len() <= most => {
                    if inbox.send(b.to_vec()).await.is_err() {
                        break;
                    }
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                _ => break,
            }
        }
        drop(inbox);
        if tokio::time::timeout(LAST_SEND, &mut sending).await.is_err() {
            sending.abort();
        }
    });
    Link { to_peer, from_peer, peer }
}

/// Serves the public way on `listener`, which is on 127.0.0.1: what Tailscale Funnel hands over from the internet. Ends when
/// the returned task is aborted, upgrades under way with it. Each connection is handed to `on_link` with its Gate.
pub fn serve_public(listener: TcpListener, limits: Limits, on_link: impl Fn(Link, Gate) + Send + Sync + 'static) -> tokio::task::JoinHandle<()> {
    use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
    let on_link = std::sync::Arc::new(on_link);
    let door = std::sync::Arc::new(Doorway { limits, seen: Default::default() });
    tokio::spawn(async move {
        let mut upgrades = tokio::task::JoinSet::new();
        loop {
            let accepted = tokio::select! {
                a = listener.accept() => a,
                Some(_) = upgrades.join_next() => continue,
            };
            let Ok((tcp, addr)) = accepted else {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                continue;
            };
            let mut place = Place::take(&door);
            let out = place.out.clone();
            let on_link = on_link.clone();
            upgrades.spawn(async move {
                let _ = tcp.set_nodelay(true);
                let left: Left = std::sync::Arc::new(limits.budget.into());
                let socket = Metered { tcp, left: left.clone() };
                #[allow(clippy::result_large_err)]
                let check = |req: &Request, res: Response| {
                    let turned_away = |status| {
                        let mut refused = ErrorResponse::new(None);
                        *refused.status_mut() = status;
                        Err(refused)
                    };
                    // A web page says where it is from, the phone never does: one open on this Mac can't use the limits up.
                    if req.headers().contains_key("origin") {
                        return turned_away(tokio_tungstenite::tungstenite::http::StatusCode::FORBIDDEN);
                    }
                    let from = req.headers().get_all("x-forwarded-for").iter().next_back().and_then(|v| v.to_str().ok()).and_then(counted_as);
                    if place.admit(from) {
                        return Ok(res);
                    }
                    turned_away(tokio_tungstenite::tungstenite::http::StatusCode::TOO_MANY_REQUESTS)
                };
                let upgraded = tokio::select! {
                    u = tokio::time::timeout(limits.upgrade_wait, tokio_tungstenite::accept_hdr_async_with_config(socket, check, Some(ws_config()))) => u,
                    _ = out.notified() => return,
                };
                if let Ok(Ok(ws)) = upgraded {
                    let gate = Gate { wait: limits.handshake_wait, left: left.clone(), _place: place };
                    on_link(pump_public(ws, addr.to_string(), left, limits.frame, out), gate);
                }
            });
        }
    })
}

/// Connects to Lantern at `addr` as a phone would (the gateway's integration tests).
pub async fn connect_lan(addr: &str) -> Result<Link, String> {
    let tcp = TcpStream::connect(addr).await.map_err(|e| e.to_string())?;
    let (ws, _) = tokio_tungstenite::client_async_with_config(format!("ws://{addr}/"), tcp, Some(ws_config())).await.map_err(|e| e.to_string())?;
    Ok(pump(ws, addr.to_string()))
}

/// Says on the Wi-Fi that Lantern takes phones at `port`: Bonjour's `_lantern._tcp`, registered with macOS's own
/// mDNSResponder (a second responder of our own next to it isn't heard by the system's browsing). `id`: a short, stable
/// name for this Mac (from its key), which the phone matches against the one it paired with. Dropping it unregisters.
pub struct Bonjour {
    sd_ref: dns_sd::DNSServiceRef,
}

// The registration is only ever handed to DNSServiceRefDeallocate, once, from Drop.
unsafe impl Send for Bonjour {}

pub const SERVICE_TYPE: &str = "_lantern._tcp";

mod dns_sd {
    use std::ffi::{c_char, c_void};

    pub type DNSServiceRef = *mut c_void;

    // In libSystem (dns_sd.h), which every macOS program links.
    extern "C" {
        #[allow(clippy::too_many_arguments)]
        pub fn DNSServiceRegister(
            sd_ref: *mut DNSServiceRef,
            flags: u32,
            interface_index: u32,
            name: *const c_char,
            regtype: *const c_char,
            domain: *const c_char,
            host: *const c_char,
            port: u16,
            txt_len: u16,
            txt_record: *const c_void,
            callback: *const c_void,
            context: *mut c_void,
        ) -> i32;
        pub fn DNSServiceRefDeallocate(sd_ref: DNSServiceRef);
    }
}

/// A TXT record: each `key=value` with its length before it.
fn txt_record(pairs: &[(&str, &str)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (k, v) in pairs {
        let entry = format!("{k}={v}");
        let bytes = &entry.as_bytes()[..entry.len().min(255)];
        out.push(bytes.len() as u8);
        out.extend_from_slice(bytes);
    }
    out
}

impl Bonjour {
    pub fn advertise(port: u16, mac_name: &str, id: &str) -> Result<Self, String> {
        let instance: String = mac_name.chars().filter(|c| !c.is_control() && *c != '.').take(60).collect();
        let name = std::ffi::CString::new(instance).map_err(|e| e.to_string())?;
        let regtype = std::ffi::CString::new(SERVICE_TYPE).map_err(|e| e.to_string())?;
        let txt = txt_record(&[("v", "1"), ("id", id)]);
        let mut sd_ref: dns_sd::DNSServiceRef = std::ptr::null_mut();
        // SAFETY: every pointer is valid for the call; no callback is given, so nothing is called back later; the
        // registration lives until Drop deallocates it.
        let err = unsafe { dns_sd::DNSServiceRegister(&mut sd_ref, 0, 0, name.as_ptr(), regtype.as_ptr(), std::ptr::null(), std::ptr::null(), port.to_be(), txt.len() as u16, txt.as_ptr().cast(), std::ptr::null(), std::ptr::null_mut()) };
        if err != 0 || sd_ref.is_null() {
            return Err(format!("Bonjour wouldn't take Lantern's record (error {err})."));
        }
        Ok(Self { sd_ref })
    }
}

impl Drop for Bonjour {
    fn drop(&mut self) {
        // SAFETY: sd_ref came from a successful DNSServiceRegister and is deallocated only here.
        unsafe { dns_sd::DNSServiceRefDeallocate(self.sd_ref) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn frames_cross_the_wifi_transport_both_ways() {
        let (got_tx, mut got_rx) = mpsc::unbounded_channel();
        let (task, port) = serve_lan(0, move |link| {
            let _ = got_tx.send(link);
        })
        .await
        .unwrap();
        let mut phone = connect_lan(&format!("127.0.0.1:{port}")).await.unwrap();
        let mut mac = got_rx.recv().await.unwrap();
        phone.to_peer.send(b"hello".to_vec()).await.unwrap();
        assert_eq!(mac.from_peer.recv().await.unwrap(), b"hello");
        mac.to_peer.send(b"back".to_vec()).await.unwrap();
        assert_eq!(phone.from_peer.recv().await.unwrap(), b"back");
        task.abort();
    }

    #[tokio::test]
    async fn a_frame_bigger_than_a_noise_message_ends_the_connection() {
        let (got_tx, mut got_rx) = mpsc::unbounded_channel();
        let (task, port) = serve_lan(0, move |link| {
            let _ = got_tx.send(link);
        })
        .await
        .unwrap();
        let phone = connect_lan(&format!("127.0.0.1:{port}")).await.unwrap();
        let mut mac = got_rx.recv().await.unwrap();
        // The phone's own end won't send more than MAX_FRAME, so this goes around it, as a hostile client would.
        let tcp = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let mut big = WebSocketConfig::default();
        big.max_message_size = None;
        big.max_frame_size = None;
        let (mut raw, _) = tokio_tungstenite::client_async_with_config(format!("ws://127.0.0.1:{port}/"), tcp, Some(big)).await.unwrap();
        let mut hostile = got_rx.recv().await.unwrap();
        let _ = raw.send(Message::Binary(vec![0u8; MAX_FRAME + 1].into())).await;
        assert!(tokio::time::timeout(std::time::Duration::from_secs(5), hostile.from_peer.recv()).await.unwrap().is_none(), "closed without a frame");
        drop(phone);
        assert!(mac.from_peer.recv().await.is_none());
        task.abort();
    }

    #[tokio::test]
    async fn a_connection_that_never_upgrades_doesnt_hold_up_the_next_phone() {
        let (got_tx, mut got_rx) = mpsc::unbounded_channel();
        let (task, port) = serve_lan(0, move |link| {
            let _ = got_tx.send(link);
        })
        .await
        .unwrap();
        // Opens a connection and says nothing.
        let _idle = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let started = std::time::Instant::now();
        let _phone = connect_lan(&format!("127.0.0.1:{port}")).await.unwrap();
        let link = tokio::time::timeout(std::time::Duration::from_secs(1), got_rx.recv()).await.expect("let in within a second");
        assert!(link.is_some() && started.elapsed() < std::time::Duration::from_secs(1));
        task.abort();
    }

    #[test]
    fn a_txt_record_is_length_prefixed_pairs() {
        assert_eq!(txt_record(&[("v", "1"), ("id", "ab")]), b"\x03v=1\x05id=ab".to_vec());
    }

    #[test]
    fn bonjour_takes_lanterns_record_and_lets_it_go() {
        let b = Bonjour::advertise(47999, "Lantern test", "test-id").expect("mDNSResponder registers it");
        drop(b);
    }

    #[tokio::test]
    async fn memory_links_carry_frames_like_the_real_one() {
        let (mut a, mut b) = link_pair();
        a.to_peer.send(vec![1]).await.unwrap();
        assert_eq!(b.from_peer.recv().await, Some(vec![1]));
        b.to_peer.send(vec![2]).await.unwrap();
        assert_eq!(a.from_peer.recv().await, Some(vec![2]));
        drop(a);
        assert!(b.from_peer.recv().await.is_none());
    }
}

#[cfg(test)]
mod public_tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    const SMALL: Limits = Limits { unfinished: 3, unfinished_per_address: 2, per_window: 100, per_window_per_address: 100, ..PUBLIC };

    type Ws = tokio_tungstenite::WebSocketStream<TcpStream>;
    type Got = Arc<Mutex<Vec<(Link, Gate)>>>;

    struct Door {
        addr: std::net::SocketAddr,
        got: Got,
        task: tokio::task::JoinHandle<()>,
    }

    async fn door(limits: Limits) -> Door {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let got: Got = Default::default();
        let kept = got.clone();
        let task = serve_public(listener, limits, move |link, gate| kept.lock().unwrap().push((link, gate)));
        Door { addr, got, task }
    }

    impl Door {
        /// A connection from `from`, as Funnel says it (X-Forwarded-For): None when it is turned away.
        async fn knock(&self, from: Option<&str>) -> Option<Ws> {
            let mut req = format!("ws://{}/", self.addr).into_client_request().unwrap();
            if let Some(from) = from {
                req.headers_mut().insert("x-forwarded-for", from.parse().unwrap());
            }
            let tcp = TcpStream::connect(self.addr).await.unwrap();
            let had = self.got.lock().unwrap().len();
            let ws = tokio::time::timeout(Duration::from_secs(2), tokio_tungstenite::client_async(req, tcp)).await.ok()?.ok()?.0;
            // Refused after the upgrade is refused too: the gateway is never given it.
            for _ in 0..100 {
                if self.got.lock().unwrap().len() > had {
                    return Some(ws);
                }
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            None
        }

        /// The gateway's end of the oldest connection given to it.
        fn take(&self) -> (Link, Gate) {
            self.got.lock().unwrap().remove(0)
        }
    }

    /// A stranger that upgrades and then says nothing and closes nothing: whether the Mac hung up on it within `within`.
    async fn hung_up(tcp: &mut TcpStream, within: Duration) -> bool {
        let mut buf = [0u8; 1024];
        tokio::time::timeout(within, async { while matches!(tcp.read(&mut buf).await, Ok(n) if n > 0) {} }).await.is_ok()
    }

    async fn silent_stranger(addr: std::net::SocketAddr) -> TcpStream {
        let mut tcp = TcpStream::connect(addr).await.unwrap();
        let req = "GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n";
        tcp.write_all(req.as_bytes()).await.unwrap();
        let mut buf = [0u8; 1024];
        let n = tcp.read(&mut buf).await.unwrap();
        assert!(buf[..n].starts_with(b"HTTP/1.1 101"));
        tcp
    }

    #[tokio::test]
    async fn only_so_many_are_unfinished_at_once_and_each_address_only_a_few() {
        let d = door(SMALL).await;
        let _a1 = d.knock(Some("203.0.113.1")).await.expect("first");
        let _a2 = d.knock(Some("203.0.113.1")).await.expect("second");
        let _b = d.knock(Some("203.0.113.2")).await.expect("another address");
        let mut taken: Vec<_> = (0..3).map(|_| d.take()).collect();
        assert!(d.knock(Some("203.0.113.1")).await.is_none(), "a third from one address");
        assert!(still_on(&mut taken[0].0).await, "and nobody was let go for one turned away");
    }

    async fn still_on(link: &mut Link) -> bool {
        tokio::time::timeout(Duration::from_millis(100), link.from_peer.recv()).await.is_err()
    }

    async fn let_go(link: &mut Link) -> bool {
        matches!(tokio::time::timeout(Duration::from_secs(2), link.from_peer.recv()).await, Ok(None))
    }

    #[tokio::test]
    async fn when_the_places_are_full_the_oldest_unfinished_is_let_go() {
        let d = door(SMALL).await;
        let mut kept = Vec::new();
        let mut open = Vec::new();
        for n in 1..=3 {
            kept.push(d.knock(Some(&format!("203.0.113.{n}"))).await.expect("a place"));
            open.push(d.take());
        }
        let _d = d.knock(Some("203.0.113.4")).await.expect("a fourth is taken in");
        assert!(let_go(&mut open[0].0).await, "the oldest goes");
        assert!(still_on(&mut open[1].0).await);
        // One that is in keeps its place from then on: it is never the one let go.
        let (mut in_, gate) = open.remove(1);
        gate.open();
        for n in 5..=8 {
            kept.push(d.knock(Some(&format!("203.0.113.{n}"))).await.expect("taken in"));
        }
        assert!(still_on(&mut in_).await);
    }

    #[tokio::test]
    async fn connections_that_send_no_request_dont_keep_others_out() {
        let d = door(SMALL).await;
        let mut silent = Vec::new();
        for _ in 0..SMALL.unfinished {
            silent.push(TcpStream::connect(d.addr).await.unwrap());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(d.knock(Some("203.0.113.1")).await.is_some());
        assert!(hung_up(&mut silent[0], Duration::from_secs(1)).await, "the oldest of them made room");
    }

    #[tokio::test]
    async fn a_request_with_an_origin_is_turned_away() {
        let d = door(SMALL).await;
        let mut req = format!("ws://{}/", d.addr).into_client_request().unwrap();
        req.headers_mut().insert("origin", "http://localhost:3000".parse().unwrap());
        let tcp = TcpStream::connect(d.addr).await.unwrap();
        assert!(tokio_tungstenite::client_async(req, tcp).await.is_err(), "a web page on this Mac");
        assert!(d.got.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn new_connections_are_capped_for_each_address_and_in_all() {
        let d = door(Limits { per_window: 3, per_window_per_address: 2, window: Duration::from_millis(600), ..PUBLIC }).await;
        for _ in 0..2 {
            assert!(d.knock(Some("2001:db8:1:2::1")).await.is_some());
            drop(d.take());
        }
        assert!(d.knock(Some("2001:db8:1:2::9")).await.is_none(), "a third from the same /64");
        assert!(d.knock(Some("2001:db8:9::1")).await.is_some(), "another address, and the refused one cost nothing");
        drop(d.take());
        assert!(d.knock(Some("198.51.100.7")).await.is_none(), "over the cap in all");
        tokio::time::sleep(Duration::from_millis(700)).await;
        assert!(d.knock(Some("198.51.100.7")).await.is_some(), "a new window");
    }

    #[tokio::test]
    async fn a_connection_with_no_forwarded_address_is_still_taken() {
        let d = door(SMALL).await;
        assert!(d.knock(None).await.is_some());
    }

    #[tokio::test]
    async fn a_big_frame_is_not_taken_before_a_connection_is_in_and_is_after() {
        let d = door(SMALL).await;
        let mut ws = d.knock(None).await.unwrap();
        let (mut link, gate) = d.take();
        let _ = ws.send(Message::Binary(vec![0; SMALL.frame + 1].into())).await;
        assert!(tokio::time::timeout(Duration::from_secs(2), link.from_peer.recv()).await.expect("closed").is_none());
        drop(gate);

        let mut ws = d.knock(None).await.unwrap();
        let (mut link, gate) = d.take();
        ws.send(Message::Binary(vec![1; 96].into())).await.unwrap();
        assert_eq!(link.from_peer.recv().await.unwrap().len(), 96);
        gate.open();
        ws.send(Message::Binary(vec![2; 40_000].into())).await.unwrap();
        assert_eq!(tokio::time::timeout(Duration::from_secs(2), link.from_peer.recv()).await.unwrap().unwrap().len(), 40_000);
    }

    #[tokio::test]
    async fn many_small_frames_before_a_connection_is_in_end_it_too() {
        let d = door(SMALL).await;
        let mut ws = d.knock(None).await.unwrap();
        let (mut link, _gate) = d.take();
        for _ in 0..20 {
            let _ = ws.send(Message::Binary(vec![0; 1024].into())).await;
        }
        let mut taken = 0;
        while let Some(f) = tokio::time::timeout(Duration::from_secs(2), link.from_peer.recv()).await.expect("closed") {
            taken += f.len();
        }
        assert!(taken <= SMALL.budget, "{taken}");
    }

    #[tokio::test]
    async fn a_connection_let_go_of_is_hung_up_though_the_other_end_says_nothing() {
        let d = door(SMALL).await;
        let mut tcp = silent_stranger(d.addr).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        drop(d.take());
        assert!(hung_up(&mut tcp, Duration::from_secs(8)).await);
    }

    #[tokio::test]
    async fn an_upgrade_that_doesnt_finish_is_dropped_and_so_are_all_when_the_listener_stops() {
        let d = door(Limits { upgrade_wait: Duration::from_millis(200), ..SMALL }).await;
        let mut slow = TcpStream::connect(d.addr).await.unwrap();
        assert!(hung_up(&mut slow, Duration::from_secs(2)).await);

        let d = door(SMALL).await;
        let mut slow = TcpStream::connect(d.addr).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        d.task.abort();
        assert!(hung_up(&mut slow, Duration::from_secs(1)).await);
    }
}
