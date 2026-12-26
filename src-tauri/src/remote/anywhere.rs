//! "Reach this Mac from anywhere": the public way in for paired phones, through Tailscale Funnel, so the phone needs no
//! Tailscale of its own. While the setting and Remote control are on, a listener of its own on 127.0.0.1 takes what the Funnel
//! hands over (see Gateway::serve_public for what it lets in) and the Funnel is kept open on a port of its own, so the web
//! Claude connector's is never touched. Off, the listener and its connections go at once and the Funnel is taken down, tried
//! until it is done. Quitting takes it down too, and a launch first takes down what a crash left. One the person removed in
//! Tailscale switches the setting off.

use crate::remote::pairing::RemoteStore;
use crate::webclaude::funnel::{self, Fail, Reach};
use crate::webclaude::keeper::{Link, Outside, Pace, Seen, Shown};
use crate::webclaude::mcp::BoxFut;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio::time::Instant;

/// The local port the Funnel hands over to: two above the one phones on the Wi-Fi use, so a dev run has its own.
pub fn port() -> u16 {
    let wifi = super::port();
    wifi.checked_add(2).unwrap_or(wifi - 2)
}

/// What the keeper needs of Remote control.
pub trait Door: Send + Sync {
    /// Remote control is listening for phones.
    fn ready(&self) -> bool;
    /// Serves the public way on `listener` until the task ends (None: Remote control isn't listening after all).
    fn serve(&self, listener: TcpListener) -> Option<JoinHandle<()>>;
    /// The public name is new: phones connected directly are let go of, so they come back and learn it.
    fn tell_again(&self) {}
}

const REMOVED: &str = "Public access was turned off in Tailscale, so this is off now. Turn it on to open it again.";

/// The real Tailscale.
struct World;

impl Outside for World {
    fn open(&self, port: u16, put_back: bool) -> BoxFut<Result<Reach, Fail>> {
        Box::pin(async move {
            // No test ever reaches the real one.
            if cfg!(test) {
                return Err("No Tailscale in tests.".to_string().into());
            }
            funnel::open_phone(port, put_back).await
        })
    }
    fn close(&self, port: u16) -> BoxFut<Result<bool, Fail>> {
        self.close_telling(port, Box::new(|| {}))
    }
    fn close_telling(&self, port: u16, before_off: Box<dyn FnOnce() + Send>) -> BoxFut<Result<bool, Fail>> {
        Box::pin(async move {
            if cfg!(test) {
                return Ok(false);
            }
            funnel::close_phone(port, before_off).await
        })
    }
    fn addresses(&self) -> Vec<String> {
        crate::remote::interface_addresses().into_iter().map(|(name, ip)| format!("{name} {ip}")).collect()
    }
}

struct Trouble {
    why: String,
    since: Instant,
    since_ms: u64,
}

#[derive(Default)]
struct Health {
    /// The public address, as last confirmed.
    base: Option<String>,
    trouble: Option<Trouble>,
    tries: u32,
    /// When to try again (in trouble), or to look at the Funnel again (when well).
    next: Option<Instant>,
    /// The Funnel was taken off a port another app has. Once is enough, until the port is Lantern's again.
    cleared: bool,
}

pub struct Anywhere {
    store: Arc<RemoteStore>,
    port: u16,
    outside: Box<dyn Outside>,
    pace: Pace,
    server: Mutex<Option<JoinHandle<()>>>,
    health: Mutex<Health>,
    /// Counts the turn-offs: one ends a try under way.
    offs: tokio::sync::watch::Sender<u64>,
    /// Has the keeper look now.
    nudge: tokio::sync::Notify,
    /// Tailscale is asked to change one thing at a time, and what is saved of it follows before the next.
    funnel: tokio::sync::Mutex<()>,
    /// Until what an earlier run left open has been dealt with.
    leftover: AtomicBool,
    /// Lantern is going: nothing is opened any more.
    quitting: AtomicBool,
}

impl Anywhere {
    pub fn new(store: Arc<RemoteStore>) -> Self {
        Self::with(store, port(), Box::new(World), Pace::default())
    }

    pub(crate) fn with(store: Arc<RemoteStore>, port: u16, outside: Box<dyn Outside>, pace: Pace) -> Self {
        Self { store, port, outside, pace, server: Mutex::default(), health: Mutex::default(), offs: tokio::sync::watch::Sender::new(0), nudge: tokio::sync::Notify::new(), funnel: Default::default(), leftover: AtomicBool::new(true), quitting: AtomicBool::new(false) }
    }

    /// The switch. Off, nothing listens from this moment; the keeper takes the Funnel down.
    pub fn set(&self, on: bool) -> Result<(), String> {
        let saved = self.store.set_anywhere(on);
        *self.health.lock().unwrap() = Health::default();
        if !on {
            self.offs.send_modify(|n| *n += 1);
            if let Some(task) = self.server.lock().unwrap().as_ref() {
                task.abort();
            }
        }
        self.nudge.notify_one();
        saved
    }

    /// Remote control started or stopped: look now.
    pub fn nudge(&self) {
        {
            let mut h = self.health.lock().unwrap();
            h.tries = 0;
            h.next = None;
        }
        self.nudge.notify_one();
    }

    #[cfg(test)]
    fn drop_listener(&self) {
        if let Some(task) = self.server.lock().unwrap().as_ref() {
            task.abort();
        }
    }

    /// Lantern is going: nothing is opened from now on, phones from outside are let go of, and the Funnel is taken down if
    /// Tailscale does it `within` this. Else the next launch does.
    pub async fn quit(&self, within: Duration) {
        self.quitting.store(true, SeqCst);
        self.offs.send_modify(|n| *n += 1);
        if let Some(task) = self.server.lock().unwrap().as_ref() {
            task.abort();
        }
        if self.store.saved().anywhere_opened {
            let _ = tokio::time::timeout(within, self.take_down()).await;
        }
    }

    fn alive(&self) -> bool {
        self.server.lock().unwrap().as_ref().is_some_and(|t| !t.is_finished())
    }

    /// How the public way really is.
    pub fn shown(&self) -> Shown {
        let (saved, alive) = (self.store.saved(), self.alive());
        let h = self.health.lock().unwrap();
        let (error, since) = (h.trouble.as_ref().map(|t| t.why.clone()), h.trouble.as_ref().map(|t| t.since_ms));
        if !saved.anywhere {
            if saved.anywhere_opened && h.trouble.is_some() {
                return Shown { link: Link::Closing, base: None, error, since };
            }
            let removed = saved.anywhere_closed;
            return Shown { link: if removed { Link::Gone } else { Link::Off }, base: None, error: removed.then(|| REMOVED.to_string()), since: None };
        }
        let link = match &h.trouble {
            Some(t) if t.since.elapsed() >= self.pace.grace => Link::Down,
            None if alive && h.base.is_some() => Link::On,
            _ => Link::Starting,
        };
        Shown { link, base: h.base.clone().filter(|_| link == Link::On), error, since }
    }

    async fn unlisten(&self) {
        let task = self.server.lock().unwrap().take();
        if let Some(task) = task {
            task.abort();
            let _ = task.await;
        }
    }

    fn unwell(&self, why: String) {
        let mut h = self.health.lock().unwrap();
        let wait = self.pace.first_retry.saturating_mul(1 << h.tries.min(16)).min(self.pace.max_retry);
        h.tries += 1;
        h.next = Some(Instant::now() + wait);
        match &mut h.trouble {
            Some(t) => t.why = why,
            None => h.trouble = Some(Trouble { why, since: Instant::now(), since_ms: self.outside.wall_ms() }),
        }
    }

    /// Closes what Tailscale has of this way, and notes it. Whether that is done with.
    async fn take_down(&self) -> bool {
        let _one = self.funnel.lock().await;
        let seen_open = self.store.saved().anywhere_was_open;
        // Forgotten just before `off` runs: a quit cut off once Tailscale has closed it isn't taken for a removal afterwards,
        // and one cut off before anything was asked still knows it was seen open.
        let store = self.store.clone();
        match self.outside.close_telling(self.port, Box::new(move || store.set_anywhere_was_open(false))).await {
            Ok(was_public) => {
                // Seen open, not closed by Lantern since, and not public now: the person removed it.
                if !was_public && seen_open && self.store.saved().anywhere {
                    self.store.anywhere_removed();
                } else {
                    self.store.set_anywhere_was_open(false);
                    self.store.set_anywhere_opened(false);
                }
                *self.health.lock().unwrap() = Health::default();
                true
            }
            Err(f) => {
                self.unwell(f.why);
                false
            }
        }
    }

    /// Another program has the port: the Funnel would hand it what phones send, so it is taken down.
    async fn port_taken(&self) {
        if !self.health.lock().unwrap().cleared {
            let _one = self.funnel.lock().await;
            let closed = self.outside.close(self.port).await.is_ok();
            self.health.lock().unwrap().cleared = closed;
            if closed {
                self.store.set_anywhere_was_open(false);
                self.store.set_anywhere_opened(false);
            }
        }
        self.unwell(format!("Another app on this Mac is using port {}, which reaching it from anywhere needs.", self.port));
    }

    async fn listen(&self, door: &dyn Door) -> Result<(), String> {
        self.unlisten().await;
        let mut tries = 0;
        let listener = loop {
            match TcpListener::bind(("127.0.0.1", self.port)).await {
                // A process Lantern starts holds a copy of a socket just closed until its own program runs.
                Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && tries < 5 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                r => break r,
            }
        };
        match listener {
            Ok(listener) => {
                *self.server.lock().unwrap() = door.serve(listener);
                Ok(())
            }
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => Err(String::new()),
            Err(e) => Err(format!("Lantern couldn't listen on port {}: {e}.", self.port)),
        }
    }

    /// One look: what is wanted is made so. `moved`: the Mac slept or changed network, so nothing waits for its turn.
    async fn step(&self, door: &dyn Door, moved: bool) {
        // Before the setting is read: a turn-off after that is heard.
        let mut off = self.offs.subscribe();
        if self.quitting.load(SeqCst) {
            return;
        }
        let mut saved = self.store.saved();
        let due = moved || self.health.lock().unwrap().next.is_none_or(|n| Instant::now() >= n);
        // What an earlier run left open (it crashed, or Tailscale didn't close it in time) goes before anything else.
        if self.leftover.load(SeqCst) {
            if saved.anywhere_opened {
                if !due {
                    return;
                }
                let done = tokio::select! {
                    done = self.take_down() => done,
                    _ = off.changed() => return,
                };
                if !done {
                    return;
                }
                saved = self.store.saved();
            }
            self.leftover.store(false, SeqCst);
        }
        if !(saved.anywhere && saved.enabled) {
            self.unlisten().await;
            if saved.anywhere_opened && due {
                self.take_down().await;
            }
            return;
        }
        if self.health.lock().unwrap().trouble.is_some() && !due {
            return;
        }
        let fresh = !self.alive();
        if fresh {
            // Remote control is still starting (at launch): the Funnel it had is left as it is.
            if !door.ready() {
                return;
            }
            match self.listen(door).await {
                Ok(()) => self.health.lock().unwrap().cleared = false,
                Err(why) if why.is_empty() => return self.port_taken().await,
                Err(why) => return self.unwell(why),
            }
        }
        if !(fresh || due) {
            return;
        }
        let _one = self.funnel.lock().await;
        if self.quitting.load(SeqCst) {
            return;
        }
        let put_back = !self.store.saved().anywhere_was_open;
        if put_back {
            // Saved first: a Lantern that quits now still takes it down when it is no longer wanted.
            self.store.set_anywhere_opened(true);
        }
        let opened = tokio::select! {
            r = self.outside.open(self.port, put_back) => r,
            _ = off.changed() => return,
        };
        match opened {
            Ok(Reach::Open(base)) => {
                let new = self.store.set_anywhere_name(base.trim_start_matches("https://"));
                self.store.set_anywhere_was_open(true);
                self.store.set_anywhere_opened(true);
                *self.health.lock().unwrap() = Health { base: Some(base), next: Some(Instant::now() + self.pace.funnel), ..Health::default() };
                if new {
                    door.tell_again();
                }
            }
            Ok(Reach::Gone) => {
                self.store.anywhere_removed();
                *self.health.lock().unwrap() = Health::default();
                self.unlisten().await;
            }
            Err(f) => self.unwell(f.why),
        }
    }

    /// Runs for as long as Lantern does. `changed` is called when what Settings shows changes.
    pub async fn keep(self: Arc<Self>, door: Arc<dyn Door>, changed: Arc<dyn Fn() + Send + Sync>) {
        let mut seen = Seen::now(self.outside.as_ref());
        let mut said: Option<Shown> = None;
        loop {
            let look = Seen::now(self.outside.as_ref());
            let moved = seen.moved(&look, self.pace.slept);
            seen = look;
            if moved {
                self.health.lock().unwrap().tries = 0;
            }
            self.step(door.as_ref(), moved).await;
            let shown = self.shown();
            if said.as_ref() != Some(&shown) {
                said = Some(shown);
                changed();
            }
            let saved = self.store.saved();
            if !saved.anywhere && !saved.anywhere_opened {
                self.nudge.notified().await;
                seen = Seen::now(self.outside.as_ref());
                continue;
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::gateway::tests::{phone_on, rig, Rig};
    use crate::remote::protocol::PROTOCOL_VERSION;
    use crate::remote::secure::generate_keypair;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
    use tokio::net::TcpStream;

    /// A Tailscale the test drives: `why` is what is wrong with it, `hangs` that it doesn't answer, `public` whether its Funnel
    /// sends to the phone's way now.
    #[derive(Default)]
    struct Fake {
        why: Mutex<Option<String>>,
        hangs: AtomicBool,
        /// A close lands, and Tailscale never says so.
        stalls: AtomicBool,
        public: AtomicBool,
        puts: AtomicU32,
        closes: AtomicU32,
        looks: AtomicU32,
    }
    impl Outside for Arc<Fake> {
        fn open(&self, _: u16, put_back: bool) -> BoxFut<Result<Reach, Fail>> {
            let me = self.clone();
            Box::pin(async move {
                me.looks.fetch_add(1, SeqCst);
                if me.hangs.load(SeqCst) {
                    std::future::pending::<()>().await;
                }
                if let Some(why) = me.why.lock().unwrap().clone() {
                    return Err(why.into());
                }
                if !me.public.load(SeqCst) {
                    if !put_back {
                        return Ok(Reach::Gone);
                    }
                    me.puts.fetch_add(1, SeqCst);
                    me.public.store(true, SeqCst);
                }
                Ok(Reach::Open("https://mac.tail0.ts.net:10000".into()))
            })
        }
        fn close(&self, port: u16) -> BoxFut<Result<bool, Fail>> {
            self.close_telling(port, Box::new(|| {}))
        }
        fn close_telling(&self, _: u16, before_off: Box<dyn FnOnce() + Send>) -> BoxFut<Result<bool, Fail>> {
            let me = self.clone();
            Box::pin(async move {
                me.closes.fetch_add(1, SeqCst);
                if me.hangs.load(SeqCst) {
                    std::future::pending::<()>().await;
                }
                if me.public.load(SeqCst) {
                    before_off();
                }
                let was = me.public.swap(false, SeqCst);
                if me.stalls.load(SeqCst) {
                    std::future::pending::<()>().await;
                }
                Ok(was)
            })
        }
        fn addresses(&self) -> Vec<String> {
            vec![]
        }
    }

    /// Remote control, as the keeper sees it, on a real gateway.
    struct Gate {
        gw: Arc<crate::remote::gateway::Gateway>,
        on: AtomicBool,
        told: AtomicU32,
    }
    impl Door for Gate {
        fn ready(&self) -> bool {
            self.on.load(SeqCst)
        }
        fn serve(&self, listener: TcpListener) -> Option<JoinHandle<()>> {
            self.ready().then(|| self.gw.serve_public(listener))
        }
        fn tell_again(&self) {
            self.told.fetch_add(1, SeqCst);
        }
    }

    struct Way {
        r: Rig,
        it: Arc<Anywhere>,
        door: Arc<Gate>,
        tailscale: Arc<Fake>,
        port: u16,
        task: Option<JoinHandle<()>>,
    }
    impl Drop for Way {
        fn drop(&mut self) {
            self.task.iter().for_each(|t| t.abort());
        }
    }

    fn pace() -> Pace {
        Pace { tick: Duration::from_millis(20), first_retry: Duration::from_millis(20), max_retry: Duration::from_millis(80), funnel: Duration::from_millis(60), grace: Duration::from_millis(150), slept: Duration::from_secs(20) }
    }

    async fn way() -> Way {
        let r = rig();
        let port = TcpListener::bind(("127.0.0.1", 0)).await.unwrap().local_addr().unwrap().port();
        let tailscale = Arc::new(Fake::default());
        let it = Arc::new(Anywhere::with(r.store.clone(), port, Box::new(tailscale.clone()), pace()));
        let door = Arc::new(Gate { gw: r.gw.clone(), on: AtomicBool::new(true), told: AtomicU32::new(0) });
        let mut w = Way { r, it, door, tailscale, port, task: None };
        w.start();
        w
    }

    impl Way {
        fn start(&mut self) {
            self.task = Some(tokio::spawn(self.it.clone().keep(self.door.clone(), Arc::new(|| {}))));
        }
        async fn listens(&self) -> bool {
            TcpStream::connect(("127.0.0.1", self.port)).await.is_ok()
        }
        async fn until_link(&self, link: Link) {
            until(&format!("{link:?}"), || self.it.shown().link == link).await;
        }
    }

    async fn until(what: &str, f: impl Fn() -> bool) {
        for _ in 0..300 {
            if f() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("never: {what}");
    }

    /// Time for the keeper to have taken a few looks.
    async fn a_while() {
        tokio::time::sleep(Duration::from_millis(200)).await;
    }

    #[tokio::test]
    async fn off_until_it_is_turned_on_then_it_listens_and_opens_and_phones_learn_the_name() {
        let w = way().await;
        a_while().await;
        assert!(!w.listens().await, "off by default");
        assert_eq!((w.tailscale.looks.load(SeqCst), w.tailscale.closes.load(SeqCst)), (0, 0), "Tailscale isn't even asked");
        assert_eq!(w.it.shown().link, Link::Off);
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        assert!(w.listens().await);
        assert_eq!(w.tailscale.puts.load(SeqCst), 1);
        assert_eq!(w.it.shown().base.as_deref(), Some("https://mac.tail0.ts.net:10000"));
        assert_eq!(w.r.store.saved().anywhere_name.as_deref(), Some("mac.tail0.ts.net:10000"));
        a_while().await;
        assert_eq!(w.door.told.load(SeqCst), 1, "phones connected at home are told once");
    }

    #[tokio::test]
    async fn turned_off_the_listener_its_connections_and_the_funnel_all_go() {
        let w = way().await;
        let key = generate_keypair().unwrap();
        let secret = crate::remote::gateway::tests::offer_secret(&w.r.store);
        drop(crate::remote::gateway::tests::phone(&w.r.gw, &key, Some(secret), PROTOCOL_VERSION).await.unwrap());
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        let link = crate::remote::transport::connect_lan(&format!("127.0.0.1:{}", w.port)).await.unwrap();
        let mut p = phone_on(link, &key, None, PROTOCOL_VERSION, &[]).await.unwrap();
        w.it.set(false).unwrap();
        tokio::time::timeout(Duration::from_secs(1), async { while p.link.from_peer.recv().await.is_some() {} }).await.expect("the public connection ends");
        until("closed", || !w.tailscale.public.load(SeqCst)).await;
        w.until_link(Link::Off).await;
        assert!(!w.listens().await);
        assert_eq!(w.r.store.saved().anywhere_name, None, "and the name is forgotten");
        a_while().await;
        assert_eq!((w.tailscale.puts.load(SeqCst), w.tailscale.closes.load(SeqCst)), (1, 1), "once, and nothing opens it again");
    }

    #[tokio::test]
    async fn remote_control_off_takes_it_down_and_on_again_opens_it() {
        let w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        w.r.store.set_enabled(false).unwrap();
        w.door.on.store(false, SeqCst);
        w.it.nudge();
        until("closed", || !w.tailscale.public.load(SeqCst)).await;
        until("deaf", || std::net::TcpStream::connect(("127.0.0.1", w.port)).is_err()).await;
        assert!(w.r.store.saved().anywhere, "the setting is kept");
        w.r.store.set_enabled(true).unwrap();
        w.door.on.store(true, SeqCst);
        w.it.nudge();
        w.until_link(Link::On).await;
        assert!(w.tailscale.public.load(SeqCst));
    }

    /// A Mac where an earlier run of Lantern had it on and never took the Funnel down (a crash), seen open when `seen`.
    async fn after_a_crash(seen: bool, public: bool, listening: bool) -> (Way, Arc<Gate>) {
        let r = rig();
        r.store.set_anywhere(true).unwrap();
        r.store.set_anywhere_opened(true);
        if seen {
            r.store.set_anywhere_was_open(true);
        }
        let port = TcpListener::bind(("127.0.0.1", 0)).await.unwrap().local_addr().unwrap().port();
        let tailscale = Arc::new(Fake::default());
        tailscale.public.store(public, SeqCst);
        let it = Arc::new(Anywhere::with(r.store.clone(), port, Box::new(tailscale.clone()), pace()));
        let door = Arc::new(Gate { gw: r.gw.clone(), on: AtomicBool::new(listening), told: AtomicU32::new(0) });
        let mut w = Way { r, it, door: door.clone(), tailscale, port, task: None };
        w.start();
        (w, door)
    }

    #[tokio::test]
    async fn what_a_crash_left_is_closed_before_anything_else() {
        let (w, door) = after_a_crash(true, true, false).await;
        until("closed", || !w.tailscale.public.load(SeqCst)).await;
        assert_eq!(w.tailscale.looks.load(SeqCst), 0, "before Remote control is even listening");
        assert_eq!(w.it.shown().link, Link::Starting);
        door.on.store(true, SeqCst);
        w.it.nudge();
        w.until_link(Link::On).await;
        assert!(w.r.store.saved().anywhere, "it was Lantern's own leftover: still on");
    }

    #[tokio::test]
    async fn one_removed_while_lantern_wasnt_running_switches_it_off_and_says_so() {
        let (w, _) = after_a_crash(true, false, true).await;
        until("off", || !w.r.store.saved().anywhere).await;
        a_while().await;
        assert_eq!(w.tailscale.puts.load(SeqCst), 0, "not opened again");
        let shown = w.it.shown();
        assert_eq!(shown.link, Link::Gone);
        assert!(shown.error.unwrap().contains("Tailscale"));
        assert_eq!(w.r.store.saved().anywhere_name, None);
        assert!(!w.listens().await);
    }

    #[tokio::test]
    async fn a_crash_before_it_was_ever_open_isnt_taken_for_a_removal() {
        let (w, _) = after_a_crash(false, false, true).await;
        w.until_link(Link::On).await;
        assert!(w.r.store.saved().anywhere);
    }

    #[tokio::test]
    async fn quitting_takes_the_funnel_down_and_the_next_launch_opens_it_again() {
        let mut w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        w.it.quit(Duration::from_secs(1)).await;
        assert!(!w.tailscale.public.load(SeqCst));
        until("deaf", || std::net::TcpStream::connect(("127.0.0.1", w.port)).is_err()).await;
        a_while().await;
        assert!(!w.tailscale.public.load(SeqCst), "and nothing opens it on the way out");
        assert!(w.r.store.saved().anywhere);
        // The next launch.
        w.task.take().unwrap().abort();
        w.it = Arc::new(Anywhere::with(w.r.store.clone(), w.port, Box::new(w.tailscale.clone()), pace()));
        w.start();
        w.until_link(Link::On).await;
        assert!(w.tailscale.public.load(SeqCst));
    }

    #[tokio::test]
    async fn a_quit_cut_off_after_the_funnel_closed_isnt_taken_for_a_removal() {
        let mut w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        w.tailscale.stalls.store(true, SeqCst);
        w.it.quit(Duration::from_millis(200)).await;
        assert!(!w.tailscale.public.load(SeqCst));
        w.tailscale.stalls.store(false, SeqCst);
        w.task.take().unwrap().abort();
        w.it = Arc::new(Anywhere::with(w.r.store.clone(), w.port, Box::new(w.tailscale.clone()), pace()));
        w.start();
        w.until_link(Link::On).await;
        assert!(w.r.store.saved().anywhere, "still on");
    }

    /// The person removes it and quits before Lantern has looked again, and Tailscale is too slow to say anything: it was never
    /// asked to close, so what was seen open still counts, and the next launch doesn't open it again.
    #[tokio::test]
    async fn one_removed_just_before_a_quit_that_times_out_stays_removed() {
        let mut w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        assert!(w.r.store.saved().anywhere_was_open, "seen open");
        w.task.take().unwrap().abort();
        w.tailscale.public.store(false, SeqCst);
        w.tailscale.hangs.store(true, SeqCst);
        w.it.quit(Duration::from_millis(200)).await;
        w.tailscale.hangs.store(false, SeqCst);
        w.it = Arc::new(Anywhere::with(w.r.store.clone(), w.port, Box::new(w.tailscale.clone()), pace()));
        w.start();
        until("off", || !w.r.store.saved().anywhere).await;
        a_while().await;
        assert_eq!(w.tailscale.puts.load(SeqCst), 1, "not opened again");
    }

    #[tokio::test]
    async fn quitting_doesnt_wait_for_a_tailscale_that_hangs() {
        let w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        w.tailscale.hangs.store(true, SeqCst);
        tokio::time::timeout(Duration::from_secs(1), w.it.quit(Duration::from_millis(200))).await.expect("gave up in its time");
        assert!(w.r.store.saved().anywhere_opened, "left for the next launch");
    }

    #[tokio::test]
    async fn turned_off_while_tailscale_hangs_it_is_off_at_once_and_taken_down() {
        let w = way().await;
        w.tailscale.hangs.store(true, SeqCst);
        w.it.set(true).unwrap();
        until("trying", || w.tailscale.looks.load(SeqCst) > 0).await;
        assert_eq!(w.it.shown().link, Link::Starting);
        w.it.set(false).unwrap();
        w.until_link(Link::Off).await;
        until("deaf", || std::net::TcpStream::connect(("127.0.0.1", w.port)).is_err()).await;
        assert_eq!(w.tailscale.closes.load(SeqCst), 1, "it may have been opened all the same");
    }

    #[tokio::test]
    async fn what_is_wrong_is_said_in_words_and_tried_again() {
        let w = way().await;
        *w.tailscale.why.lock().unwrap() = Some("Tailscale is off.".into());
        w.it.set(true).unwrap();
        until("why", || w.it.shown().error.is_some()).await;
        assert_eq!(w.it.shown().link, Link::Starting);
        w.until_link(Link::Down).await;
        assert_eq!(w.it.shown().error.as_deref(), Some("Tailscale is off."));
        *w.tailscale.why.lock().unwrap() = None;
        w.until_link(Link::On).await;
        assert_eq!(w.it.shown().error, None);
    }

    #[tokio::test]
    async fn one_the_user_closed_in_tailscale_stays_closed_until_the_switch_is_thrown_again() {
        let w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        w.tailscale.public.store(false, SeqCst);
        w.until_link(Link::Gone).await;
        a_while().await;
        assert!(!w.tailscale.public.load(SeqCst));
        assert!(!w.r.store.saved().anywhere, "switched off");
        assert!(w.r.store.saved().anywhere_closed, "and still said after a restart");
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        assert!(w.tailscale.public.load(SeqCst));
    }

    #[tokio::test]
    async fn a_port_another_app_has_takes_the_funnel_down_and_says_so() {
        let r = rig();
        r.store.set_anywhere(true).unwrap();
        r.store.set_anywhere_opened(true);
        let other = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = other.local_addr().unwrap().port();
        let tailscale = Arc::new(Fake::default());
        tailscale.public.store(true, SeqCst);
        let it = Arc::new(Anywhere::with(r.store.clone(), port, Box::new(tailscale.clone()), pace()));
        let door = Arc::new(Gate { gw: r.gw.clone(), on: AtomicBool::new(true), told: AtomicU32::new(0) });
        let task = tokio::spawn(it.clone().keep(door, Arc::new(|| {})));
        until("closed", || !tailscale.public.load(SeqCst)).await;
        until("why", || it.shown().error.is_some()).await;
        assert!(it.shown().error.unwrap().contains(&port.to_string()));
        a_while().await;
        assert_eq!((tailscale.looks.load(SeqCst), tailscale.closes.load(SeqCst)), (0, 2), "not opened; taken down as a leftover, then once for the port");
        drop(other);
        until("on", || it.shown().link == Link::On).await;
        task.abort();
    }

    #[tokio::test]
    async fn a_listener_that_dies_with_remote_control_is_started_again() {
        let w = way().await;
        w.it.set(true).unwrap();
        w.until_link(Link::On).await;
        // As Remote control restarting does: the gateway that was serving is gone.
        w.it.drop_listener();
        until("listening", || std::net::TcpStream::connect(("127.0.0.1", w.port)).is_ok()).await;
    }
}
