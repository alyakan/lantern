//! Keeps the connector up for as long as its setting is on. The server on 127.0.0.1 and the Funnel are looked after
//! apart: a Tailscale that isn't ready (it often isn't when Lantern opens at login) leaves the server listening, and only
//! the Funnel is tried again. What Settings shows comes from here: from the listener's own answer and from Tailscale, never
//! from the setting alone.
//!
//! It never leaves the public address sending claude.ai's calls to something else: turned off, or with another app on the
//! port, the Funnel is taken down, and that is tried until it is done. One the user closed in Tailscale stays closed.

use super::funnel::{Fail, Reach};
use super::mcp::{BoxFut, Mac};
use super::server;
use super::WebClaude;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

/// What the keeper needs of the world outside Lantern. The tests bring their own, so none of them runs Tailscale.
pub trait Outside: Send + Sync {
    /// Whether 127.0.0.1:`port` is on the internet. One that isn't is put there when `put_back`, else it is `Gone`.
    fn open(&self, port: u16, put_back: bool) -> BoxFut<Result<Reach, Fail>>;
    /// Takes it off again. Whether it was on the internet.
    fn close(&self, port: u16) -> BoxFut<Result<bool, Fail>>;
    /// `close`, running `before_off` once it has found a public Funnel of this way's and is about to take it off: never when
    /// there is nothing to close, or it couldn't tell. One that can't say when does it first.
    fn close_telling(&self, port: u16, before_off: Box<dyn FnOnce() + Send>) -> BoxFut<Result<bool, Fail>> {
        before_off();
        self.close(port)
    }
    /// Whether a Lantern answers on 127.0.0.1:`port`.
    fn hello(&self, port: u16) -> BoxFut<bool> {
        Box::pin(server::says_hello(port))
    }
    /// This Mac's addresses: another set of them is another network, or Tailscale coming up.
    fn addresses(&self) -> Vec<String>;
    /// The time of day, which goes on while the Mac sleeps (an Instant doesn't).
    fn wall_ms(&self) -> u64 {
        server::now_ms()
    }
}

/// The real one. `public`: through Tailscale Funnel, else on this Mac only (a dev run).
pub struct World {
    pub public: bool,
}

impl Outside for World {
    fn open(&self, port: u16, put_back: bool) -> BoxFut<Result<Reach, Fail>> {
        let public = self.public;
        Box::pin(async move { if public { super::funnel::open(port, put_back).await } else { Ok(Reach::Open(format!("http://127.0.0.1:{port}"))) } })
    }
    fn close(&self, port: u16) -> BoxFut<Result<bool, Fail>> {
        let public = self.public;
        Box::pin(async move { if public { super::funnel::close(port).await } else { Ok(false) } })
    }
    fn addresses(&self) -> Vec<String> {
        crate::remote::interface_addresses().into_iter().map(|(name, ip)| format!("{name} {ip}")).collect()
    }
}

/// How often it looks, and how long it waits.
#[derive(Debug, Clone, Copy)]
pub struct Pace {
    /// Between looks at the listener, the clock and the network.
    pub tick: Duration,
    /// The wait after a first failure; it doubles up to `max_retry`.
    pub first_retry: Duration,
    pub max_retry: Duration,
    /// Between looks at the Funnel while all is well (each runs the `tailscale` command).
    pub funnel: Duration,
    /// How long trouble counts as still starting, before the user is told.
    pub grace: Duration,
    /// The clock running this far ahead of the time awake means the Mac slept.
    pub slept: Duration,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            tick: Duration::from_secs(10),
            first_retry: Duration::from_secs(2),
            max_retry: Duration::from_secs(120),
            funnel: Duration::from_secs(300),
            grace: Duration::from_secs(90),
            slept: Duration::from_secs(20),
        }
    }
}

/// What Settings says of the connector.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Link {
    Off,
    /// Coming up, or in trouble for less than `Pace::grace`.
    Starting,
    /// The listener answers and the Funnel is open.
    On,
    /// Still not working after the grace.
    Down,
    /// The user turned public access off in Tailscale: Lantern leaves it off until they ask for it.
    Gone,
    /// Off, but Tailscale couldn't close the public address yet.
    Closing,
}

pub(super) struct Server {
    task: tokio::task::JoinHandle<()>,
    ctx: Arc<server::Ctx>,
}

struct Trouble {
    why: String,
    since: Instant,
    since_ms: u64,
    /// The user closed the Funnel in Tailscale.
    gone: bool,
}

/// Why the server couldn't be started.
enum Deaf {
    /// Another program has the port.
    Taken,
    Other(String),
}

#[derive(Default)]
pub(super) struct Health {
    /// The public address, as last confirmed.
    base: Option<String>,
    trouble: Option<Trouble>,
    tries: u32,
    /// When to try again (in trouble), or to look at the Funnel again (when well).
    next: Option<Instant>,
    /// The Funnel was open in this run, and Lantern hasn't closed it since: one that isn't there now was closed by the user,
    /// and stays closed until they ask for it. Once seen so it is saved (`Store::closed_by_user`), for the next launch.
    theirs: bool,
    /// The Funnel was taken off a port another app has. Once is enough, until the port is Lantern's again.
    cleared: bool,
    /// It is being turned on.
    opening: bool,
}

/// The keeper's word on the connector, for the view: its state, the public address, what is wrong and since when.
#[derive(Debug, Clone, PartialEq)]
pub struct Shown {
    pub link: Link,
    pub base: Option<String>,
    pub error: Option<String>,
    pub since: Option<u64>,
}

/// What a look compares with the last one: the time of day against the time awake, and the Mac's addresses.
pub(crate) struct Seen {
    wall_ms: u64,
    at: Instant,
    addresses: Vec<String>,
}

impl Seen {
    pub(crate) fn now(outside: &dyn Outside) -> Self {
        Self { wall_ms: outside.wall_ms(), at: Instant::now(), addresses: outside.addresses() }
    }

    /// Whether the Mac slept, or its network changed, between `self` and `now`.
    pub(crate) fn moved(&self, now: &Seen, slept: Duration) -> bool {
        let awake = now.at.duration_since(self.at).as_millis() as u64;
        now.wall_ms.saturating_sub(self.wall_ms) > awake + slept.as_millis() as u64 || now.addresses != self.addresses
    }
}

impl WebClaude {
    /// Whether the server's task is there and hasn't ended.
    fn alive(&self) -> bool {
        self.server.lock().unwrap().as_ref().is_some_and(|s| !s.task.is_finished())
    }

    /// How the connector really is.
    pub fn shown(&self) -> Shown {
        let (enabled, alive) = (self.store.enabled(), self.alive());
        let h = self.health.lock().unwrap();
        if !enabled {
            let closing = !h.opening && self.store.take_down();
            let trouble = h.trouble.as_ref().filter(|_| closing);
            return Shown { link: if closing { Link::Closing } else { Link::Off }, base: None, error: trouble.map(|t| t.why.clone()), since: trouble.map(|t| t.since_ms) };
        }
        let link = match &h.trouble {
            Some(t) if t.gone => Link::Gone,
            Some(t) if t.since.elapsed() >= self.pace.grace => Link::Down,
            None if alive && h.base.is_some() => Link::On,
            _ => Link::Starting,
        };
        Shown {
            link,
            base: h.base.clone().filter(|_| link == Link::On),
            error: h.trouble.as_ref().map(|t| t.why.clone()),
            since: h.trouble.as_ref().map(|t| t.since_ms),
        }
    }

    /// Whether Lantern's own server answers on the port (another app's answer doesn't count).
    async fn answers(&self) -> bool {
        for _ in 0..2 {
            if self.alive() && self.outside.hello(self.port).await {
                return true;
            }
        }
        false
    }

    /// Starts the server, on 127.0.0.1 only. One that was there is ended first.
    async fn listen(&self, mac: &Arc<dyn Mac>) -> Result<(), Deaf> {
        self.unlisten().await;
        let port = self.port;
        let mut tries = 0;
        let bound = loop {
            match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                // A process Lantern starts holds a copy of a socket just closed until its own program runs: a moment, not another app.
                Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && tries < 5 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                r => break r,
            }
        };
        let listener = bound.map_err(|e| {
            if e.kind() == std::io::ErrorKind::AddrInUse {
                Deaf::Taken
            } else {
                Deaf::Other(format!("Lantern couldn't listen on port {port}: {e}."))
            }
        })?;
        let known = self.health.lock().unwrap().base.clone();
        let ctx = Arc::new(server::Ctx { store: self.store.clone(), mac: mac.clone(), public: Mutex::new(known) });
        let task = tokio::spawn(server::serve(listener, ctx.clone()));
        *self.server.lock().unwrap() = Some(Server { task, ctx });
        if self.answers().await {
            Ok(())
        } else {
            Err(Deaf::Other(format!("Lantern listens on port {port}, but gets no answer from it.")))
        }
    }

    /// Who has the port, in words, and whether it is another Lantern (a dev run, or a second copy).
    async fn holder(&self) -> (String, bool) {
        let ours = self.outside.hello(self.port).await;
        let who = if ours { "Another copy of Lantern" } else { "Another app on this Mac" };
        (format!("{who} is using port {}, which the connector needs.", self.port), ours)
    }

    /// Another program has the port. The Funnel would send it claude.ai's calls, tokens included, so it is taken down: once,
    /// and again only if that failed. Another Lantern keeps it: that is its Funnel now.
    async fn port_taken(&self, off: &mut tokio::sync::watch::Receiver<u64>) {
        let (mut why, ours) = self.holder().await;
        if !ours && !self.health.lock().unwrap().cleared {
            let closed = tokio::select! {
                r = self.outside.close(self.port) => r,
                // Turning off closes it itself.
                _ = off.changed() => return,
            };
            let mut h = self.health.lock().unwrap();
            h.cleared = closed.is_ok();
            // Closed by Lantern, so Lantern may open it again.
            if closed.as_ref().map_or_else(|f| f.started, |open| *open) {
                h.theirs = false;
                self.store.set_closed_by_user(false);
            }
            if let Err(f) = closed {
                why = format!("{why} The public address couldn't be closed yet, so what claude.ai sends may reach that app. {}", f.why);
            }
        }
        self.unwell(why);
    }

    /// Takes the Funnel down after the setting went off. One that fails is tried again (see `keep`), also after a restart.
    async fn take_down(&self) {
        match self.outside.close(self.port).await {
            Ok(_) => {
                self.store.set_take_down(false);
                *self.health.lock().unwrap() = Health::default();
            }
            Err(f) => self.unwell(f.why),
        }
    }

    /// Ends the server and every connection it has.
    async fn unlisten(&self) {
        let server = self.server.lock().unwrap().take();
        if let Some(s) = server {
            s.task.abort();
            let _ = s.task.await;
        }
    }

    fn well(&self, base: String) {
        if let Some(s) = self.server.lock().unwrap().as_ref() {
            *s.ctx.public.lock().unwrap() = Some(base.clone());
        }
        *self.health.lock().unwrap() = Health { base: Some(base), next: Some(Instant::now() + self.pace.funnel), theirs: true, ..Health::default() };
        self.store.set_closed_by_user(false);
    }

    fn unwell(&self, why: String) {
        self.trouble(why, false);
    }

    fn trouble(&self, why: String, gone: bool) {
        let mut h = self.health.lock().unwrap();
        let wait = self.pace.first_retry.saturating_mul(1 << h.tries.min(16)).min(self.pace.max_retry);
        h.tries += 1;
        h.next = Some(Instant::now() + wait);
        // The same trouble, or the next one in a row, keeps its time: the user is told once.
        match &mut h.trouble {
            Some(t) => (t.why, t.gone) = (why, gone),
            None => h.trouble = Some(Trouble { why, since: Instant::now(), since_ms: self.outside.wall_ms(), gone }),
        }
    }

    /// One look: a server that doesn't answer is started again, and a Funnel that isn't there is put back, unless the user
    /// closed it. In trouble it waits for its next turn, unless `now`. While the setting is off it only takes down a Funnel
    /// still to be closed, and it ends at once when it is turned off. `asked`: the user asked for it, so a Funnel they closed is
    /// put back too.
    async fn check(&self, mac: &Arc<dyn Mac>, now: bool, asked: bool) {
        // Before the setting is read: a turn-off after that is heard.
        let mut off = self.offs.subscribe();
        let _held = self.lifecycle.lock().await;
        // Here, not before the lock: a look under way then could still find the Funnel closed, and save that again.
        if asked {
            let mut h = self.health.lock().unwrap();
            h.tries = 0;
            h.theirs = false;
            self.store.set_closed_by_user(false);
        }
        let (trouble, due) = {
            let h = self.health.lock().unwrap();
            (h.trouble.is_some(), h.next.is_none_or(|n| Instant::now() >= n))
        };
        if !self.store.enabled() {
            if self.store.take_down() && (due || now) {
                self.take_down().await;
            }
            return;
        }
        if trouble && !due && !now {
            return;
        }
        let fresh = !self.answers().await;
        if fresh {
            match self.listen(mac).await {
                Ok(()) => self.health.lock().unwrap().cleared = false,
                Err(Deaf::Taken) => return self.port_taken(&mut off).await,
                Err(Deaf::Other(why)) => return self.unwell(why),
            }
        }
        if !(fresh || due || now) {
            return;
        }
        let put_back = !self.health.lock().unwrap().theirs && !self.store.closed_by_user();
        let opened = tokio::select! {
            r = self.outside.open(self.port, put_back) => r,
            _ = off.changed() => return,
        };
        match opened {
            Ok(Reach::Open(base)) => self.well(base),
            Ok(Reach::Gone) => {
                self.store.set_closed_by_user(true);
                self.trouble("Public access was turned off in Tailscale.".into(), true);
            }
            Err(f) => self.unwell(f.why),
        }
    }

    /// Runs for as long as Lantern does. `changed` is called when what Settings shows changes.
    pub async fn keep(self: Arc<Self>, mac: Arc<dyn Mac>, changed: Arc<dyn Fn() + Send + Sync>) {
        let mut seen = Seen::now(self.outside.as_ref());
        let mut said: Option<Shown> = None;
        loop {
            if !self.store.enabled() && !self.store.take_down() {
                // A take-down that is done at last is told; a turn-off that went well has its own answer.
                if said.take().is_some_and(|s| s.link == Link::Closing) {
                    changed();
                }
                self.nudge.notified().await;
                seen = Seen::now(self.outside.as_ref());
                continue;
            }
            let look = Seen::now(self.outside.as_ref());
            let moved = seen.moved(&look, self.pace.slept);
            seen = look;
            if moved {
                self.health.lock().unwrap().tries = 0;
            }
            self.check(&mac, moved, false).await;
            let shown = self.shown();
            if said.as_ref() != Some(&shown) {
                said = Some(shown);
                changed();
            }
            let rest = {
                let h = self.health.lock().unwrap();
                let next = h.next.filter(|_| h.trouble.is_some()).map(|n| n.saturating_duration_since(Instant::now()));
                next.unwrap_or(self.pace.tick).min(self.pace.tick).max(Duration::from_millis(10))
            };
            tokio::select! {
                _ = tokio::time::sleep(rest) => {}
                _ = self.nudge.notified() => {}
            }
        }
    }

    /// The user turned it on. One that can't start stays off, with nothing listening, and the error says why. Tailscale may have
    /// opened the Funnel all the same (or Lantern quits meanwhile): then it is taken down like one turned off.
    pub async fn turn_on(&self, mac: &Arc<dyn Mac>) -> Result<(), String> {
        let mut off = self.offs.subscribe();
        let _held = self.lifecycle.lock().await;
        if self.store.enabled() {
            return Ok(());
        }
        *self.health.lock().unwrap() = Health { opening: true, ..Health::default() };
        let waits = self.store.take_down();
        let opened = match self.listen(mac).await {
            Ok(()) => {
                self.store.set_take_down(true);
                tokio::select! {
                    r = self.outside.open(self.port, true) => r,
                    _ = off.changed() => Err(Fail { why: "It was turned off again.".into(), started: true }),
                }
            }
            Err(Deaf::Taken) => Err(self.holder().await.0.into()),
            Err(Deaf::Other(why)) => Err(why.into()),
        };
        let failed = match opened {
            Ok(Reach::Open(base)) => {
                self.well(base);
                self.store.set_enabled(true);
                self.nudge.notify_one();
                return Ok(());
            }
            Ok(Reach::Gone) => Fail::from("Tailscale didn't open the public address.".to_string()),
            Err(f) => f,
        };
        self.unlisten().await;
        *self.health.lock().unwrap() = Health::default();
        self.store.set_take_down(waits || failed.started);
        // The keeper takes it down, so the user hears why at once.
        self.nudge.notify_one();
        Err(failed.why)
    }

    /// The user turned it off: a try under way ends, nothing listens, and it is taken off the internet. The setting goes
    /// first, so nothing starts it again meanwhile.
    pub async fn turn_off(&self) {
        self.store.set_enabled(false);
        self.offs.send_modify(|n| *n += 1);
        let _held = self.lifecycle.lock().await;
        // A turn-on that ended just before may have set it.
        self.store.set_enabled(false);
        self.unlisten().await;
        *self.health.lock().unwrap() = Health::default();
        self.take_down().await;
        self.nudge.notify_one();
    }

    /// "Try again": now, not at its next turn, and a Funnel the user closed in Tailscale is opened again.
    pub async fn retry(&self, mac: &Arc<dyn Mac>) {
        self.check(mac, true, true).await;
        self.nudge.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::webclaude::mcp;
    use crate::webclaude::store::Store;
    use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::SeqCst};
    use tokio::net::{TcpListener, TcpStream};

    struct NoMac;
    impl Mac for NoMac {
        fn projects(&self) -> BoxFut<Vec<(String, String)>> {
            Box::pin(async { vec![] })
        }
        fn chats(&self) -> Vec<mcp::ChatLine> {
            vec![]
        }
        fn chat_events(&self, _: &str) -> Option<Vec<crate::ui_event::UiEvent>> {
            None
        }
        fn guard(&self, _: Option<&str>) -> BoxFut<mcp::Guard> {
            Box::pin(async { Ok(vec![]) })
        }
    }

    /// A Tailscale the test drives: `why` is what is wrong with it, `hangs` that it doesn't answer. `public` is whether its Funnel
    /// sends to the connector now.
    #[derive(Default)]
    struct Fake {
        why: Mutex<Option<String>>,
        hangs: AtomicBool,
        /// An open that fails with `why` was started all the same, and took.
        took: AtomicBool,
        public: Arc<AtomicBool>,
        /// Lantern's server is there and doesn't answer.
        mute: AtomicBool,
        /// Looks, with or without putting it back.
        opens: Arc<AtomicU32>,
        /// The times it was put there.
        puts: Arc<AtomicU32>,
        /// Tries to take it down.
        closes: Arc<AtomicU32>,
        addresses: Mutex<Vec<String>>,
        ahead_ms: AtomicU64,
    }
    impl Outside for Fake {
        fn open(&self, _: u16, put_back: bool) -> BoxFut<Result<Reach, Fail>> {
            self.opens.fetch_add(1, SeqCst);
            let (why, hangs, took) = (self.why.lock().unwrap().clone(), self.hangs.load(SeqCst), self.took.load(SeqCst));
            let (public, puts) = (self.public.clone(), self.puts.clone());
            Box::pin(async move {
                if hangs {
                    std::future::pending::<()>().await;
                }
                if took {
                    public.store(true, SeqCst);
                }
                if let Some(why) = why {
                    return Err(Fail { why, started: took });
                }
                if !public.load(SeqCst) {
                    if !put_back {
                        return Ok(Reach::Gone);
                    }
                    puts.fetch_add(1, SeqCst);
                    public.store(true, SeqCst);
                }
                Ok(Reach::Open("https://mac.tail0.ts.net".into()))
            })
        }
        fn close(&self, _: u16) -> BoxFut<Result<bool, Fail>> {
            self.closes.fetch_add(1, SeqCst);
            let (why, public) = (self.why.lock().unwrap().clone(), self.public.clone());
            Box::pin(async move { why.map_or_else(|| Ok(public.swap(false, SeqCst)), |w| Err(w.into())) })
        }
        fn hello(&self, port: u16) -> BoxFut<bool> {
            let mute = self.mute.load(SeqCst);
            Box::pin(async move { !mute && server::says_hello(port).await })
        }
        fn addresses(&self) -> Vec<String> {
            self.addresses.lock().unwrap().clone()
        }
        fn wall_ms(&self) -> u64 {
            server::now_ms() + self.ahead_ms.load(SeqCst)
        }
    }

    const QUICK: Pace = Pace {
        tick: Duration::from_millis(20),
        first_retry: Duration::from_millis(20),
        max_retry: Duration::from_millis(60),
        funnel: Duration::from_secs(3600),
        grace: Duration::from_millis(400),
        slept: Duration::from_secs(20),
    };

    struct Rig {
        web: Arc<WebClaude>,
        tailscale: Arc<Fake>,
        mac: Arc<dyn Mac>,
        port: u16,
        changes: Arc<AtomicU32>,
        keeper: Option<tokio::task::JoinHandle<()>>,
    }
    impl Drop for Rig {
        fn drop(&mut self) {
            if let Some(k) = &self.keeper {
                k.abort();
            }
        }
    }
    impl Rig {
        /// A connector whose setting is `on`, on a free port, not kept yet.
        async fn new(on: bool, pace: Pace) -> Rig {
            let port = own_port().await;
            let store = Store::load(None);
            if on {
                store.set_enabled(true);
            }
            Self::with(store, Arc::new(Fake::default()), port, pace)
        }
        fn with(store: Store, tailscale: Arc<Fake>, port: u16, pace: Pace) -> Rig {
            let web = Arc::new(WebClaude::with(store, port, tailscale.clone(), pace));
            Rig { web, tailscale, mac: Arc::new(NoMac), port, changes: Arc::default(), keeper: None }
        }
        /// What is wrong with Tailscale from now on, or nothing.
        fn tailscale_is(&self, why: Option<&str>) {
            *self.tailscale.why.lock().unwrap() = why.map(String::from);
        }
        fn public(&self) -> bool {
            self.tailscale.public.load(SeqCst)
        }
        /// What Lantern does at launch.
        fn launch(&mut self) {
            let changes = self.changes.clone();
            let count = Arc::new(move || {
                changes.fetch_add(1, SeqCst);
            });
            self.keeper = Some(tokio::spawn(self.web.clone().keep(self.mac.clone(), count)));
        }
        async fn listens(&self) -> bool {
            TcpStream::connect(("127.0.0.1", self.port)).await.is_ok()
        }
        /// Nothing listens any more. Another test starting a process may hold the closed socket for a moment (see `listen`).
        async fn silent(&self) -> bool {
            for _ in 0..50 {
                if !self.listens().await {
                    return true;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            false
        }
        async fn until_link(&self, link: Link) {
            until(&format!("{link:?}"), || self.web.shown().link == link).await;
        }
    }

    /// A free port no other test gets: below the range the system hands out, where one just let go can be given to another test.
    async fn own_port() -> u16 {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let start = std::process::id() % 200 * 100;
        loop {
            let port = (20_000 + start + NEXT.fetch_add(1, SeqCst)) as u16;
            // Asked, not tried by listening there: a socket just closed may still be held (see `silent`).
            if TcpStream::connect(("127.0.0.1", port)).await.is_err() {
                return port;
            }
        }
    }

    /// Another app that listens on the port, and hangs up on whoever calls.
    async fn another_app(port: u16) -> tokio::task::JoinHandle<()> {
        hangs_up(TcpListener::bind(("127.0.0.1", port)).await.unwrap())
    }
    /// One that stayed silent instead would keep every hello waiting for its whole time-out.
    fn hangs_up(listener: TcpListener) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move { while listener.accept().await.is_ok() {} })
    }

    async fn until(what: &str, f: impl Fn() -> bool) {
        for _ in 0..500 {
            if f() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("never: {what}");
    }

    /// 2026-12-23: Lantern opened at login, ten seconds before Tailscale was up. It gave up, stopped listening, and claude.ai
    /// got a 502 from then on.
    #[tokio::test]
    async fn a_tailscale_that_isnt_ready_at_launch_leaves_the_server_listening_and_is_tried_again() {
        let mut r = Rig::new(true, QUICK).await;
        *r.tailscale.why.lock().unwrap() = Some("Tailscale is off.".into());
        r.launch();
        until("a second try", || r.tailscale.opens.load(SeqCst) >= 2).await;
        assert!(r.listens().await, "the Funnel Tailscale kept from last time needs something to send to");
        assert_ne!(r.web.shown().link, Link::On);
        assert_eq!(r.web.shown().error.as_deref(), Some("Tailscale is off."));
        *r.tailscale.why.lock().unwrap() = None;
        r.until_link(Link::On).await;
        assert_eq!(r.web.shown().base.as_deref(), Some("https://mac.tail0.ts.net"));
        assert_eq!(r.web.shown().error, None);
    }

    #[tokio::test]
    async fn a_port_still_taken_at_launch_is_tried_again_until_it_is_free() {
        let mut r = Rig::new(true, QUICK).await;
        let previous = another_app(r.port).await;
        r.launch();
        until("why", || r.web.shown().error.is_some()).await;
        assert!(r.web.shown().error.unwrap().contains(&r.port.to_string()));
        assert_eq!(r.tailscale.opens.load(SeqCst), 0, "nothing is put on the internet while the port is someone else's");
        previous.abort();
        r.until_link(Link::On).await;
        assert!(r.listens().await);
    }

    /// Switched off and on, or restarted, while a process Lantern just started still holds the closed socket.
    #[tokio::test]
    async fn a_port_held_for_a_moment_is_no_error() {
        let r = Rig::new(false, QUICK).await;
        let held = TcpListener::bind(("127.0.0.1", r.port)).await.unwrap();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(80)).await;
            drop(held);
        });
        assert_eq!(r.web.turn_on(&r.mac).await, Ok(()));
    }

    #[tokio::test]
    async fn a_server_that_dies_is_started_again() {
        let mut r = Rig::new(true, QUICK).await;
        r.launch();
        r.until_link(Link::On).await;
        let before = r.tailscale.opens.load(SeqCst);
        r.web.server.lock().unwrap().as_ref().unwrap().task.abort();
        until("the Funnel looked at again with the new server", || r.tailscale.opens.load(SeqCst) > before).await;
        r.until_link(Link::On).await;
        assert!(r.listens().await);
    }

    #[tokio::test]
    async fn turned_off_nothing_starts_it_again() {
        let mut r = Rig::new(true, QUICK).await;
        r.launch();
        r.until_link(Link::On).await;
        r.web.turn_off().await;
        assert!(r.silent().await);
        assert_eq!((r.web.shown().link, r.web.shown().base), (Link::Off, None));
        assert_eq!(r.tailscale.closes.load(SeqCst), 1);
        let opens = r.tailscale.opens.load(SeqCst);
        // Many ticks, a wake, another network and a stray Try again.
        r.tailscale.ahead_ms.store(3_600_000, SeqCst);
        r.tailscale.addresses.lock().unwrap().push("en0 192.168.1.9".into());
        r.web.retry(&r.mac).await;
        tokio::time::sleep(QUICK.tick * 10).await;
        assert!(r.silent().await);
        assert_eq!(r.tailscale.opens.load(SeqCst), opens);
        assert!(!r.web.store.enabled());
    }

    #[tokio::test]
    async fn turning_off_doesnt_wait_for_a_tailscale_that_hangs_and_ends_the_try_under_way() {
        let mut r = Rig::new(true, QUICK).await;
        r.tailscale.hangs.store(true, SeqCst);
        r.launch();
        until("a try", || r.tailscale.opens.load(SeqCst) == 1).await;
        tokio::time::timeout(Duration::from_secs(2), r.web.turn_off()).await.expect("off doesn't wait for the try");
        tokio::time::sleep(QUICK.tick * 10).await;
        assert!(r.silent().await);
        assert_eq!(r.tailscale.opens.load(SeqCst), 1);
        assert_eq!(r.tailscale.closes.load(SeqCst), 1, "what the ended try may have opened is closed");
    }

    #[tokio::test]
    async fn off_wins_over_a_turn_on_still_under_way() {
        let r = Rig::new(false, QUICK).await;
        r.tailscale.hangs.store(true, SeqCst);
        let (web, mac) = (r.web.clone(), r.mac.clone());
        let on = tokio::spawn(async move { web.turn_on(&mac).await });
        until("a try", || r.tailscale.opens.load(SeqCst) == 1).await;
        tokio::time::timeout(Duration::from_secs(2), r.web.turn_off()).await.expect("off doesn't wait for the try");
        assert!(on.await.unwrap().is_err());
        assert!(!r.web.store.enabled());
        assert!(r.silent().await);
    }

    #[tokio::test]
    async fn turned_on_while_lantern_runs_it_is_kept_too() {
        let mut r = Rig::new(false, QUICK).await;
        r.launch();
        tokio::time::sleep(QUICK.tick * 3).await;
        assert!(r.silent().await, "off, nothing listens");
        r.web.turn_on(&r.mac).await.unwrap();
        assert_eq!(r.web.shown().link, Link::On);
        let before = r.tailscale.opens.load(SeqCst);
        r.web.server.lock().unwrap().as_ref().unwrap().task.abort();
        until("a new server", || r.tailscale.opens.load(SeqCst) > before).await;
        r.until_link(Link::On).await;
    }

    #[tokio::test]
    async fn one_that_cant_be_turned_on_stays_off_with_nothing_listening() {
        let mut r = Rig::new(false, QUICK).await;
        r.launch();
        *r.tailscale.why.lock().unwrap() = Some("Funnel isn't allowed.".into());
        assert_eq!(r.web.turn_on(&r.mac).await, Err("Funnel isn't allowed.".into()));
        assert!(!r.web.store.enabled());
        assert!(r.silent().await);
        assert_eq!(r.web.shown().link, Link::Off);
    }

    #[tokio::test]
    async fn a_wake_and_another_network_each_look_at_the_funnel_at_once() {
        let mut r = Rig::new(true, QUICK).await;
        r.launch();
        r.until_link(Link::On).await;
        tokio::time::sleep(QUICK.tick * 5).await;
        assert_eq!(r.tailscale.opens.load(SeqCst), 1, "not on every tick");
        r.tailscale.ahead_ms.store(3_600_000, SeqCst);
        until("a look after the wake", || r.tailscale.opens.load(SeqCst) == 2).await;
        r.tailscale.addresses.lock().unwrap().push("en0 192.168.1.9".into());
        until("a look on the new network", || r.tailscale.opens.load(SeqCst) == 3).await;
        tokio::time::sleep(QUICK.tick * 5).await;
        assert_eq!(r.tailscale.opens.load(SeqCst), 3, "once for each");
    }

    #[tokio::test]
    async fn trouble_counts_as_starting_at_first_then_as_down_and_the_window_hears_of_each_change_once() {
        let mut r = Rig::new(true, QUICK).await;
        *r.tailscale.why.lock().unwrap() = Some("Tailscale is off.".into());
        r.launch();
        until("why", || r.web.shown().error.is_some()).await;
        assert_eq!(r.web.shown().link, Link::Starting);
        r.until_link(Link::Down).await;
        let since = r.web.shown().since;
        assert!(since.is_some());
        until("the window told", || r.changes.load(SeqCst) == 2).await;
        let opens = r.tailscale.opens.load(SeqCst);
        until("more tries", || r.tailscale.opens.load(SeqCst) > opens + 3).await;
        assert_eq!(r.changes.load(SeqCst), 2, "the same trouble isn't news again");
        assert_eq!(r.web.shown().since, since);
        *r.tailscale.why.lock().unwrap() = None;
        r.web.retry(&r.mac).await;
        assert_eq!(r.web.shown().link, Link::On);
        assert_eq!(r.web.shown().since, None);
    }

    #[tokio::test]
    async fn try_again_tries_now_without_waiting_for_the_next_turn() {
        let slow = Pace { first_retry: Duration::from_secs(600), max_retry: Duration::from_secs(600), tick: Duration::from_secs(600), ..QUICK };
        let mut r = Rig::new(true, slow).await;
        *r.tailscale.why.lock().unwrap() = Some("Tailscale is off.".into());
        r.launch();
        until("why", || r.web.shown().error.is_some()).await;
        *r.tailscale.why.lock().unwrap() = None;
        r.web.retry(&r.mac).await;
        assert_eq!(r.web.shown().link, Link::On);
    }

    /// The Funnel from last time would send claude.ai's calls, tokens included, to whatever app has the port.
    #[tokio::test]
    async fn a_port_another_app_has_takes_the_funnel_down_once_and_it_comes_back_with_the_port() {
        let mut r = Rig::new(true, QUICK).await;
        r.tailscale.public.store(true, SeqCst);
        let other = another_app(r.port).await;
        r.launch();
        until("the Funnel taken down", || !r.public()).await;
        until("why", || r.web.shown().error.is_some()).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(r.tailscale.closes.load(SeqCst), 1, "once, not on every retry");
        assert_eq!(r.tailscale.puts.load(SeqCst), 0);
        other.abort();
        r.until_link(Link::On).await;
        assert!(r.public());
    }

    #[tokio::test]
    async fn a_funnel_that_couldnt_be_taken_off_another_apps_port_is_tried_again() {
        let mut r = Rig::new(true, QUICK).await;
        r.tailscale.public.store(true, SeqCst);
        r.tailscale_is(Some("Tailscale didn't answer."));
        let other = another_app(r.port).await;
        r.launch();
        until("two tries", || r.tailscale.closes.load(SeqCst) >= 2).await;
        assert!(r.web.shown().error.unwrap().contains("couldn't be closed yet"), "{:?}", r.web.shown());
        r.tailscale_is(None);
        until("the Funnel taken down", || !r.public()).await;
        other.abort();
    }

    #[tokio::test]
    async fn a_port_another_lantern_answers_on_keeps_its_funnel() {
        let mut r = Rig::new(true, QUICK).await;
        r.tailscale.public.store(true, SeqCst);
        let listener = TcpListener::bind(("127.0.0.1", r.port)).await.unwrap();
        let ctx = Arc::new(server::Ctx { store: Arc::new(Store::load(None)), mac: r.mac.clone(), public: Mutex::new(None) });
        let other = tokio::spawn(server::serve(listener, ctx));
        r.launch();
        until("why", || r.web.shown().error.is_some()).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(r.tailscale.closes.load(SeqCst), 0);
        assert!(r.public());
        assert!(r.web.shown().error.unwrap().contains("Another copy of Lantern"), "{:?}", r.web.shown());
        other.abort();
    }

    /// Turned off while Tailscale doesn't answer: its Funnel would be back with it, the setting off.
    #[tokio::test]
    async fn a_take_down_that_failed_is_tried_again_while_off_until_it_is_done() {
        let mut r = Rig::new(true, QUICK).await;
        r.launch();
        r.until_link(Link::On).await;
        r.tailscale_is(Some("Tailscale is off."));
        r.web.turn_off().await;
        assert!(r.silent().await);
        assert_eq!((r.web.shown().link, r.web.shown().error.as_deref()), (Link::Closing, Some("Tailscale is off.")));
        assert!(r.web.store.take_down());
        let closes = r.tailscale.closes.load(SeqCst);
        until("more tries", || r.tailscale.closes.load(SeqCst) > closes + 1).await;
        r.tailscale_is(None);
        r.until_link(Link::Off).await;
        assert!(!r.public() && !r.web.store.take_down());
        assert_eq!(r.web.shown().error, None);
        let closes = r.tailscale.closes.load(SeqCst);
        tokio::time::sleep(QUICK.tick * 10).await;
        assert_eq!(r.tailscale.closes.load(SeqCst), closes, "done, it isn't run again");
        assert!(r.silent().await);
    }

    #[tokio::test]
    async fn a_take_down_cut_short_by_quitting_is_done_at_the_next_launch() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("webclaude.json");
        // As an older Lantern left it: no word of a take-down.
        std::fs::write(&file, r#"{"enabled": true}"#).unwrap();
        let store = Store::load(Some(file.clone()));
        assert!(!store.take_down());
        // Quit right after the setting went off, before Tailscale answered.
        store.set_enabled(false);
        let again = Store::load(Some(file.clone()));
        assert!(!again.enabled() && again.take_down(), "saved with the setting, not after the close");
        let tailscale = Arc::new(Fake::default());
        tailscale.public.store(true, SeqCst);
        *tailscale.why.lock().unwrap() = Some("Tailscale didn't answer.".into());
        let mut r = Rig::with(again, tailscale, own_port().await, QUICK);
        assert_eq!(r.web.shown().link, Link::Closing);
        r.launch();
        until("a try", || r.tailscale.closes.load(SeqCst) >= 1).await;
        r.tailscale_is(None);
        r.until_link(Link::Off).await;
        assert!(!r.public() && r.silent().await);
        assert!(!Store::load(Some(file)).take_down());
    }

    #[tokio::test]
    async fn turning_it_on_ends_a_take_down_that_waits() {
        let mut r = Rig::new(true, QUICK).await;
        r.launch();
        r.until_link(Link::On).await;
        r.tailscale_is(Some("Tailscale is off."));
        r.web.turn_off().await;
        assert!(r.web.store.take_down());
        r.tailscale_is(None);
        r.web.turn_on(&r.mac).await.unwrap();
        assert!(!r.web.store.take_down());
        tokio::time::sleep(QUICK.tick * 10).await;
        assert!(r.public());
        assert_eq!(r.web.shown().link, Link::On);
    }

    #[tokio::test]
    async fn a_funnel_the_user_turned_off_in_tailscale_stays_off_until_they_ask() {
        let mut r = Rig::new(true, Pace { funnel: Duration::from_millis(40), ..QUICK }).await;
        r.launch();
        r.until_link(Link::On).await;
        assert_eq!(r.tailscale.puts.load(SeqCst), 1, "at launch it is opened");
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        assert_eq!(r.web.shown().error.as_deref(), Some("Public access was turned off in Tailscale."));
        // Later ticks, a wake, another network, and Tailscale gone and back.
        let opens = r.tailscale.opens.load(SeqCst);
        until("more looks", || r.tailscale.opens.load(SeqCst) > opens + 3).await;
        r.tailscale.ahead_ms.store(3_600_000, SeqCst);
        r.tailscale.addresses.lock().unwrap().push("en0 192.168.1.9".into());
        r.tailscale_is(Some("Tailscale is off."));
        until("the other trouble", || r.web.shown().error.as_deref() == Some("Tailscale is off.")).await;
        r.tailscale_is(None);
        r.until_link(Link::Gone).await;
        assert_eq!(r.tailscale.puts.load(SeqCst), 1);
        assert!(!r.public() && r.listens().await);
        // Try again opens it.
        r.web.retry(&r.mac).await;
        assert_eq!(r.web.shown().link, Link::On);
        // So does off and on.
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        r.web.turn_off().await;
        r.web.turn_on(&r.mac).await.unwrap();
        assert!(r.public());
        // And one the user turns on in Tailscale again is found.
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        let puts = r.tailscale.puts.load(SeqCst);
        r.tailscale.public.store(true, SeqCst);
        r.until_link(Link::On).await;
        assert_eq!(r.tailscale.puts.load(SeqCst), puts);
    }

    /// The user's own off isn't undone because another app had the port for a while after it.
    #[tokio::test]
    async fn a_funnel_the_user_turned_off_stays_off_after_another_app_had_the_port() {
        let mut r = Rig::new(true, Pace { funnel: Duration::from_millis(40), ..QUICK }).await;
        r.launch();
        r.until_link(Link::On).await;
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        r.web.unlisten().await;
        let other = loop {
            r.web.unlisten().await;
            if let Ok(l) = TcpListener::bind(("127.0.0.1", r.port)).await {
                break hangs_up(l);
            }
        };
        until("the port held", || r.web.shown().error.is_some_and(|e| e.contains("Another app"))).await;
        other.abort();
        r.until_link(Link::Gone).await;
        assert_eq!(r.tailscale.puts.load(SeqCst), 1);
    }

    /// The same Mac after a restart of Lantern: a new one on the store it saved. `public`: its Funnel is open then.
    async fn relaunched(mut r: Rig, file: &std::path::Path, public: bool) -> Rig {
        let (tailscale, port) = (r.tailscale.clone(), r.port);
        if let Some(k) = r.keeper.take() {
            k.abort();
            let _ = k.await;
        }
        r.web.unlisten().await;
        tailscale.public.store(public, SeqCst);
        let mut r = Rig::with(Store::load(Some(file.into())), tailscale, port, Pace { funnel: Duration::from_millis(40), ..QUICK });
        r.launch();
        r
    }

    #[tokio::test]
    async fn a_funnel_the_user_turned_off_stays_off_after_a_relaunch_too() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("webclaude.json");
        std::fs::write(&file, r#"{"enabled": true}"#).unwrap();
        let mut r = Rig::with(Store::load(Some(file.clone())), Arc::default(), own_port().await, Pace { funnel: Duration::from_millis(40), ..QUICK });
        r.launch();
        // Missing, but never seen closed by the user: opened at launch.
        r.until_link(Link::On).await;
        assert_eq!(r.tailscale.puts.load(SeqCst), 1);
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        let r = relaunched(r, &file, false).await;
        r.until_link(Link::Gone).await;
        let opens = r.tailscale.opens.load(SeqCst);
        until("more looks", || r.tailscale.opens.load(SeqCst) > opens + 3).await;
        assert_eq!(r.web.shown().link, Link::Gone);
        assert_eq!(r.tailscale.puts.load(SeqCst), 1);
        r.web.retry(&r.mac).await;
        assert_eq!((r.web.shown().link, r.tailscale.puts.load(SeqCst)), (Link::On, 2));
        // Asked for: a launch that finds it missing opens it again.
        let r = relaunched(r, &file, false).await;
        until("opened at launch", || r.tailscale.puts.load(SeqCst) == 3).await;
        // Found open again (the user put it back in Tailscale): closed by them no more.
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        r.tailscale.public.store(true, SeqCst);
        r.until_link(Link::On).await;
        let r = relaunched(r, &file, false).await;
        until("opened at launch", || r.tailscale.puts.load(SeqCst) == 4).await;
        // Off and on is asking for it as well.
        r.tailscale.public.store(false, SeqCst);
        r.until_link(Link::Gone).await;
        r.web.turn_off().await;
        r.web.turn_on(&r.mac).await.unwrap();
        let r = relaunched(r, &file, false).await;
        until("opened at launch", || r.tailscale.puts.load(SeqCst) == 6).await;
    }

    #[tokio::test]
    async fn a_funnel_lantern_closed_for_another_app_isnt_the_users_doing_after_a_relaunch() {
        let mut r = Rig::new(true, QUICK).await;
        // Closed by the user once, opened again by them while Lantern was quit, and now another app has the port.
        r.web.store.set_closed_by_user(true);
        r.tailscale.public.store(true, SeqCst);
        let other = another_app(r.port).await;
        r.launch();
        until("the Funnel taken down", || !r.public()).await;
        other.abort();
        r.until_link(Link::On).await;
        assert_eq!(r.tailscale.puts.load(SeqCst), 1);
    }

    #[tokio::test]
    async fn a_server_that_listens_and_never_answers_isnt_on_and_waits_its_turn() {
        let slow = Pace { first_retry: Duration::from_secs(600), max_retry: Duration::from_secs(600), ..QUICK };
        let mut r = Rig::new(true, slow).await;
        r.tailscale.mute.store(true, SeqCst);
        r.launch();
        until("why", || r.web.shown().error.is_some()).await;
        tokio::time::sleep(QUICK.tick * 10).await;
        assert_ne!(r.web.shown().link, Link::On);
        assert_eq!(r.tailscale.opens.load(SeqCst), 0, "Tailscale isn't run for it");
        r.tailscale.mute.store(false, SeqCst);
        r.web.retry(&r.mac).await;
        assert_eq!(r.web.shown().link, Link::On);
        // Nor can it be turned on.
        r.web.turn_off().await;
        r.tailscale.mute.store(true, SeqCst);
        assert!(r.web.turn_on(&r.mac).await.is_err());
        assert!(!r.web.store.enabled() && !r.public());
    }

    /// Tailscale took the Funnel and Lantern gave up waiting for its answer: off, with the Funnel left open.
    #[tokio::test]
    async fn a_turn_on_that_failed_after_tailscale_took_it_is_taken_down_again() {
        let mut r = Rig::new(false, QUICK).await;
        r.launch();
        r.tailscale.took.store(true, SeqCst);
        r.tailscale_is(Some("Tailscale didn't answer in time."));
        assert_eq!(r.web.turn_on(&r.mac).await, Err("Tailscale didn't answer in time.".into()));
        assert!(!r.web.store.enabled());
        assert!(r.public() && r.web.store.take_down());
        assert_eq!(r.web.shown().link, Link::Closing);
        r.tailscale_is(None);
        r.until_link(Link::Off).await;
        assert!(!r.public() && !r.web.store.take_down());
        // One that never got as far leaves nothing to take down.
        r.tailscale.took.store(false, SeqCst);
        r.tailscale_is(Some("Tailscale is off."));
        assert!(r.web.turn_on(&r.mac).await.is_err());
        assert_eq!(r.web.shown().link, Link::Off);
    }
}
