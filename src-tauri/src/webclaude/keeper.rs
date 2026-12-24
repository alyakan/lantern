//! Keeps the connector up for as long as its setting is on. The server on 127.0.0.1 and the Funnel are looked after
//! apart: a Tailscale that isn't ready (it often isn't when Lantern opens at login) leaves the server listening, and only
//! the Funnel is tried again. What Settings shows comes from here: from the listener's own answer and from Tailscale, never
//! from the setting alone.

use super::mcp::{BoxFut, Mac};
use super::server;
use super::WebClaude;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

/// What the keeper needs of the world outside Lantern. The tests bring their own, so none of them runs Tailscale.
pub trait Outside: Send + Sync {
    /// Puts 127.0.0.1:`port` on the internet, or finds it there already. Its public base address.
    fn open(&self, port: u16) -> BoxFut<Result<String, String>>;
    /// Takes it off again.
    fn close(&self, port: u16) -> BoxFut<Result<(), String>>;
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
    fn open(&self, port: u16) -> BoxFut<Result<String, String>> {
        let public = self.public;
        Box::pin(async move { if public { super::funnel::open(port).await } else { Ok(format!("http://127.0.0.1:{port}")) } })
    }
    fn close(&self, port: u16) -> BoxFut<Result<(), String>> {
        let public = self.public;
        Box::pin(async move { if public { super::funnel::close(port).await } else { Ok(()) } })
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
}

pub(super) struct Server {
    task: tokio::task::JoinHandle<()>,
    ctx: Arc<server::Ctx>,
}

struct Trouble {
    why: String,
    since: Instant,
    since_ms: u64,
}

#[derive(Default)]
pub(super) struct Health {
    /// The public address, as last confirmed.
    base: Option<String>,
    trouble: Option<Trouble>,
    tries: u32,
    /// When to try again (in trouble), or to look at the Funnel again (when well).
    next: Option<Instant>,
    /// The Funnel couldn't be taken down when it was turned off.
    left: Option<String>,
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
struct Seen {
    wall_ms: u64,
    at: Instant,
    addresses: Vec<String>,
}

impl Seen {
    fn now(outside: &dyn Outside) -> Self {
        Self { wall_ms: outside.wall_ms(), at: Instant::now(), addresses: outside.addresses() }
    }

    /// Whether the Mac slept, or its network changed, between `self` and `now`.
    fn moved(&self, now: &Seen, slept: Duration) -> bool {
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
            return Shown { link: Link::Off, base: None, error: h.left.clone(), since: None };
        }
        let link = match &h.trouble {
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
            if self.alive() && server::says_hello(self.port).await {
                return true;
            }
        }
        false
    }

    /// Starts the server, on 127.0.0.1 only. One that was there is ended first.
    async fn listen(&self, mac: &Arc<dyn Mac>) -> Result<(), String> {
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
                format!("Another app on this Mac is using port {port}, which the connector needs.")
            } else {
                format!("Lantern couldn't listen on port {port}: {e}.")
            }
        })?;
        let known = self.health.lock().unwrap().base.clone();
        let ctx = Arc::new(server::Ctx { store: self.store.clone(), mac: mac.clone(), public: Mutex::new(known) });
        let task = tokio::spawn(server::serve(listener, ctx.clone()));
        *self.server.lock().unwrap() = Some(Server { task, ctx });
        Ok(())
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
        *self.health.lock().unwrap() = Health { base: Some(base), next: Some(Instant::now() + self.pace.funnel), ..Health::default() };
    }

    fn unwell(&self, why: String) {
        let mut h = self.health.lock().unwrap();
        let wait = self.pace.first_retry.saturating_mul(1 << h.tries.min(16)).min(self.pace.max_retry);
        h.tries += 1;
        h.next = Some(Instant::now() + wait);
        // The same trouble, or the next one in a row, keeps its time: the user is told once.
        match &mut h.trouble {
            Some(t) => t.why = why,
            None => h.trouble = Some(Trouble { why, since: Instant::now(), since_ms: self.outside.wall_ms() }),
        }
    }

    /// One look: a server that doesn't answer is started again, and a Funnel that isn't there is put back. In trouble it waits
    /// for its next turn, unless `now`. Does nothing while the setting is off, and ends at once when it is turned off.
    async fn check(&self, mac: &Arc<dyn Mac>, now: bool) {
        // Before the setting is read: a turn-off after that is heard.
        let mut off = self.offs.subscribe();
        let _held = self.lifecycle.lock().await;
        if !self.store.enabled() {
            return;
        }
        let (trouble, due) = {
            let h = self.health.lock().unwrap();
            (h.trouble.is_some(), h.next.is_none_or(|n| Instant::now() >= n))
        };
        if trouble && !due && !now {
            return;
        }
        let fresh = !self.answers().await;
        if fresh {
            if let Err(why) = self.listen(mac).await {
                return self.unwell(why);
            }
        }
        if !(fresh || due || now) {
            return;
        }
        let opened = tokio::select! {
            r = self.outside.open(self.port) => r,
            _ = off.changed() => return,
        };
        match opened {
            Ok(base) => self.well(base),
            Err(why) => self.unwell(why),
        }
    }

    /// Runs for as long as Lantern does. `changed` is called when what Settings shows changes.
    pub async fn keep(self: Arc<Self>, mac: Arc<dyn Mac>, changed: Arc<dyn Fn() + Send + Sync>) {
        let mut seen = Seen::now(self.outside.as_ref());
        let mut said: Option<Shown> = None;
        loop {
            if !self.store.enabled() {
                said = None;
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
            self.check(&mac, moved).await;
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

    /// The user turned it on. One that can't start stays off, with nothing listening, and the error says why.
    pub async fn turn_on(&self, mac: &Arc<dyn Mac>) -> Result<(), String> {
        let mut off = self.offs.subscribe();
        let _held = self.lifecycle.lock().await;
        if self.store.enabled() {
            return Ok(());
        }
        *self.health.lock().unwrap() = Health::default();
        let opened = match self.listen(mac).await {
            Ok(()) => tokio::select! {
                r = self.outside.open(self.port) => r,
                _ = off.changed() => Err("It was turned off again.".into()),
            },
            Err(e) => Err(e),
        };
        match opened {
            Ok(base) => {
                self.well(base);
                self.store.set_enabled(true);
                self.nudge.notify_one();
                Ok(())
            }
            Err(e) => {
                self.unlisten().await;
                Err(e)
            }
        }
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
        let left = self.outside.close(self.port).await.err();
        *self.health.lock().unwrap() = Health { left, ..Health::default() };
    }

    /// "Try again": now, not at its next turn.
    pub async fn retry(&self, mac: &Arc<dyn Mac>) {
        self.health.lock().unwrap().tries = 0;
        self.check(mac, true).await;
        self.nudge.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::webclaude::mcp;
    use crate::webclaude::store::Store;
    use std::sync::atomic::{AtomicU32, AtomicU64, Ordering::SeqCst};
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

    /// A Tailscale the test drives: `why` is what is wrong with it, `hangs` that it doesn't answer.
    #[derive(Default)]
    struct Fake {
        why: Mutex<Option<String>>,
        hangs: std::sync::atomic::AtomicBool,
        opens: Arc<AtomicU32>,
        closes: Arc<AtomicU32>,
        addresses: Mutex<Vec<String>>,
        ahead_ms: AtomicU64,
    }
    impl Outside for Fake {
        fn open(&self, _: u16) -> BoxFut<Result<String, String>> {
            self.opens.fetch_add(1, SeqCst);
            let (why, hangs) = (self.why.lock().unwrap().clone(), self.hangs.load(SeqCst));
            Box::pin(async move {
                if hangs {
                    std::future::pending::<()>().await;
                }
                why.map_or(Ok("https://mac.tail0.ts.net".into()), Err)
            })
        }
        fn close(&self, _: u16) -> BoxFut<Result<(), String>> {
            self.closes.fetch_add(1, SeqCst);
            Box::pin(async { Ok(()) })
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
            store.set_enabled(on);
            let tailscale = Arc::new(Fake::default());
            let web = Arc::new(WebClaude::with(store, port, tailscale.clone(), pace));
            Rig { web, tailscale, mac: Arc::new(NoMac), port, changes: Arc::default(), keeper: None }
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
        let previous = TcpListener::bind(("127.0.0.1", r.port)).await.unwrap();
        r.launch();
        until("why", || r.web.shown().error.is_some()).await;
        assert!(r.web.shown().error.unwrap().contains(&r.port.to_string()));
        assert_eq!(r.tailscale.opens.load(SeqCst), 0, "nothing is put on the internet while the port is someone else's");
        drop(previous);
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
}
