//! The web view a live view is drawn in. The seals are the phone's (WidgetBox.swift says what each is for):
//! - a content rule list that blocks every load, without which there is no web view;
//! - the widget in a sandboxed frame of a page Lantern writes, and no frames of its own;
//! - the phone's two scripts in every frame, the second in a world the page can't reach;
//! - a policy, first in both pages;
//! - nothing kept, no windows, no camera, no files, no panels;
//! - a proxy that answers nothing.
//!
//! And what a Mac adds: WebRTC, preconnect and DNS prefetching are switched off in WebKit itself (see artifacts.rs), without
//! which there is no web view either; the view never has the keyboard, no menu of the system's opens on it, and nothing can
//! be dropped on it. None of Tauri's scripts or handlers are in it: it isn't one of Tauri's web views at all.
//!
//! Everything here is on the main thread.

use super::{LiveViewEvent, Place, BLOCK_ALL, MOST_KEPT, REPORTS, TALLEST};
use base64::Engine;
use block2::RcBlock;
use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, sel, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSImage, NSMenu, NSView, NSWindowOrderingMode};
use objc2_foundation::{ns_string, NSArray, NSDictionary, NSError, NSNumber, NSPoint, NSRect, NSRunLoop, NSRunLoopCommonModes, NSSize, NSString, NSTimer, NSURL};
use objc2_web_kit::*;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{c_char, c_void};
use std::ptr::NonNull;
use std::rc::Rc;

/// How long a view may take to draw, and between two questions whether it still answers.
const DRAWN_WITHIN: f64 = 8.0;
const ASKED_EVERY: f64 = 2.0;
/// Questions left unanswered before it is let go. One can be the Mac's own sleep.
const UNANSWERED: u32 = 3;
/// Where a view being drawn stands: in the window, so its page runs as one that is seen, and out of sight.
const OUT_OF_SIGHT: f64 = -20_000.0;

/// What differs only in the tests, which have no window.
#[derive(Clone)]
pub struct Make {
    pub rules: &'static str,
    pub proxy_port: u16,
    pub runs_unseen: bool,
}

impl Default for Make {
    fn default() -> Self {
        Make { rules: BLOCK_ALL, proxy_port: 9, runs_unseen: false }
    }
}

type Tell = Rc<dyn Fn(LiveViewEvent)>;

/// One view: its web view, the box that shows only the part of it that can be seen, and who watches over it.
struct View {
    web: Retained<ViewWeb>,
    clip: Retained<NSView>,
    keeper: Retained<Keeper>,
}

thread_local! {
    /// The one used longest ago first.
    static VIEWS: RefCell<Vec<View>> = const { RefCell::new(Vec::new()) };
    static RULES: RefCell<HashMap<&'static str, Retained<WKContentRuleList>>> = RefCell::new(HashMap::new());
    /// The latest drawing asked for by each id: the rules are compiled once, off this thread, and a view may be let go meanwhile.
    static ASKED: RefCell<HashMap<String, u64>> = RefCell::new(HashMap::new());
}

/// Calls `work` once, in `seconds`, whatever the run loop is doing (a menu open, a window being dragged).
fn after(seconds: f64, work: impl FnOnce() + 'static) {
    let work = Cell::new(Some(work));
    let block = RcBlock::new(move |_: NonNull<NSTimer>| {
        if let Some(work) = work.take() {
            work()
        }
    });
    // SAFETY: the timer runs on this thread's run loop, where the block was made.
    unsafe {
        let timer = NSTimer::timerWithTimeInterval_repeats_block(seconds, false, &block);
        NSRunLoop::currentRunLoop().addTimer_forMode(&timer, NSRunLoopCommonModes);
    }
}

// ---- The web view -------------------------------------------------------------------------------------------------------

pub struct ViewWebIvars {
    /// The window's own web view, which a scroll over this one is for.
    under: Weak<WKWebView>,
}

define_class!(
    /// A web view that is only ever pointed at: no keyboard, no menu, no drop, and the wheel is the chat's.
    #[unsafe(super(WKWebView))]
    #[thread_kind = MainThreadOnly]
    #[name = "LanternLiveView"]
    #[ivars = ViewWebIvars]
    pub struct ViewWeb;

    unsafe impl NSObjectProtocol for ViewWeb {}

    impl ViewWeb {
        #[unsafe(method(acceptsFirstResponder))]
        fn accepts_first_responder(&self) -> bool { false }

        #[unsafe(method(becomeFirstResponder))]
        fn become_first_responder(&self) -> bool { false }

        #[unsafe(method(acceptsFirstMouse:))]
        fn accepts_first_mouse(&self, _event: Option<&NSEvent>) -> bool { true }

        #[unsafe(method(performKeyEquivalent:))]
        fn perform_key_equivalent(&self, _event: &NSEvent) -> bool { false }

        #[unsafe(method(scrollWheel:))]
        fn scroll_wheel(&self, event: &NSEvent) {
            // Up and down is the chat's; sideways, a table wider than the card is looked along.
            if event.scrollingDeltaX().abs() > event.scrollingDeltaY().abs() {
                let _: () = unsafe { msg_send![super(self), scrollWheel: event] };
            } else if let Some(under) = self.ivars().under.load() {
                let _: () = unsafe { msg_send![&*under, scrollWheel: event] };
            }
        }

        // The menu offers to copy, share, look up, translate and search the web for what is under it.
        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, event: &NSEvent) {
            if !event.modifierFlags().contains(NSEventModifierFlags::Control) {
                let _: () = unsafe { msg_send![super(self), mouseDown: event] };
            }
        }
        #[unsafe(method(rightMouseDown:))]
        fn right_mouse_down(&self, _event: &NSEvent) {}
        #[unsafe(method(rightMouseUp:))]
        fn right_mouse_up(&self, _event: &NSEvent) {}
        #[unsafe(method(otherMouseDown:))]
        fn other_mouse_down(&self, _event: &NSEvent) {}
        #[unsafe(method(otherMouseUp:))]
        fn other_mouse_up(&self, _event: &NSEvent) {}
        #[unsafe(method(willOpenMenu:withEvent:))]
        fn will_open_menu(&self, menu: &NSMenu, _event: &NSEvent) { menu.removeAllItems() }

        // A press held harder looks words up on the web.
        #[unsafe(method(quickLookWithEvent:))]
        fn quick_look(&self, _event: &NSEvent) {}
        #[unsafe(method(pressureChangeWithEvent:))]
        fn pressure_change(&self, _event: &NSEvent) {}

        // Services are handed what is selected.
        #[unsafe(method(validRequestorForSendType:returnType:))]
        fn valid_requestor(&self, _send: Option<&NSString>, _back: Option<&NSString>) -> *mut AnyObject { std::ptr::null_mut() }

        // A file dropped on a page is the page's to read.
        #[unsafe(method(registerForDraggedTypes:))]
        fn register_for_dragged_types(&self, _types: &AnyObject) {}
        #[unsafe(method(draggingEntered:))]
        fn dragging_entered(&self, _info: &AnyObject) -> usize { 0 }
        #[unsafe(method(draggingUpdated:))]
        fn dragging_updated(&self, _info: &AnyObject) -> usize { 0 }
        #[unsafe(method(performDragOperation:))]
        fn perform_drag_operation(&self, _info: &AnyObject) -> bool { false }
    }
);

// ---- Who watches over it ------------------------------------------------------------------------------------------------

pub struct KeeperIvars {
    id: String,
    tell: Tell,
    /// Its width and height, in the page's own points.
    width: Cell<f64>,
    height: Cell<f64>,
    zoom: Cell<f64>,
    /// Set while the page Lantern wrote is on its way in: the only navigation there ever is.
    loading: Cell<bool>,
    /// The widget's own frame, once it is there.
    frame: RefCell<Option<Retained<WKFrameInfo>>>,
    /// Its first picture has gone out.
    drawn: Cell<bool>,
    placed: Cell<bool>,
    /// The latest picture asked for, one being taken, and whether another is due after it.
    pictures: Cell<u64>,
    taking: Cell<bool>,
    unanswered: Cell<u32>,
    /// What it was asked and what it answered, for the tests to print.
    log: RefCell<Vec<String>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "LanternLiveViewKeeper"]
    #[ivars = KeeperIvars]
    pub struct Keeper;

    unsafe impl NSObjectProtocol for Keeper {}

    unsafe impl WKNavigationDelegate for Keeper {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(&self, _web: &WKWebView, action: &WKNavigationAction, answer: &block2::DynBlock<dyn Fn(WKNavigationActionPolicy)>) {
            let allowed = self.allows(action);
            answer.call((if allowed { WKNavigationActionPolicy::Allow } else { WKNavigationActionPolicy::Cancel },));
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn process_ended(&self, _web: &WKWebView) {
            stop(&self.ivars().id, self);
        }
    }

    unsafe impl WKUIDelegate for Keeper {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn new_window(&self, _web: &WKWebView, _config: &WKWebViewConfiguration, _action: &WKNavigationAction, _features: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
            None
        }

        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn open_panel(&self, _web: &WKWebView, _parameters: &WKOpenPanelParameters, _frame: &WKFrameInfo, answer: &block2::DynBlock<dyn Fn(*mut NSArray<NSURL>)>) {
            answer.call((std::ptr::null_mut(),));
        }

        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn capture(&self, _web: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, _kind: WKMediaCaptureType, answer: &block2::DynBlock<dyn Fn(WKPermissionDecision)>) {
            answer.call((WKPermissionDecision::Deny,));
        }
    }

    unsafe impl WKScriptMessageHandler for Keeper {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn heard(&self, _controller: &WKUserContentController, message: &WKScriptMessage) {
            // Only the guard's world has the handler, so this is Lantern's own script (reports.js) speaking.
            let Ok(body) = unsafe { message.body() }.downcast::<NSDictionary>() else { return };
            let kind = body.objectForKey(ns_string!("kind")).and_then(|k| k.downcast::<NSString>().ok()).map(|k| k.to_string()).unwrap_or_default();
            let value = body.objectForKey(ns_string!("value")).and_then(|v| v.downcast::<NSNumber>().ok()).map_or(0.0, |v| v.doubleValue());
            self.told(&kind, value);
        }
    }
);

impl Keeper {
    /// The phone's rule: the page Lantern wrote, then the one frame written out in it, and nothing after that.
    fn allows(&self, action: &WKNavigationAction) -> bool {
        let ivars = self.ivars();
        // SAFETY: plain getters of what WebKit just handed over.
        let (url, target) = unsafe { (action.request().URL().and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default(), action.targetFrame()) };
        let allowed = match target {
            None => false,
            Some(target) if unsafe { target.isMainFrame() } => ivars.loading.get() && url == "about:blank" && {
                ivars.loading.set(false);
                true
            },
            Some(target) => {
                let first = ivars.frame.borrow().is_none() && url == "about:srcdoc";
                if first {
                    *ivars.frame.borrow_mut() = Some(target);
                }
                first
            }
        };
        ivars.log.borrow_mut().push(format!("{} {}", if allowed { "allowed" } else { "refused" }, url.chars().take(80).collect::<String>()));
        allowed
    }

    fn told(&self, kind: &str, value: f64) {
        let ivars = self.ivars();
        match kind {
            "ready" | "height" => {
                let height = if value.is_finite() { value.ceil().clamp(1.0, TALLEST) } else { return };
                if ivars.height.replace(height) != height {
                    with(&ivars.id, |view| view.size());
                }
                self.picture_in(0.08);
                if kind == "ready" {
                    // What moves into place as it opens has, by now; and it is out of the window until it is used.
                    let id = ivars.id.clone();
                    let me = Weak::from(self);
                    self.picture_in_too(0.8);
                    after(1.2, move || {
                        if me.load().is_some_and(|k| !k.ivars().placed.get()) {
                            with(&id, |view| view.clip.removeFromSuperview());
                        }
                    });
                }
            }
            "used" => self.picture_in(0.2),
            "failed" => (ivars.tell)(LiveViewEvent::Failed),
            _ => {}
        }
    }

    /// Takes a picture in `seconds`, unless another is asked for before then.
    fn picture_in(&self, seconds: f64) {
        let nth = self.ivars().pictures.get() + 1;
        self.ivars().pictures.set(nth);
        let me = Weak::from(self);
        after(seconds, move || {
            if let Some(me) = me.load().filter(|k| k.ivars().pictures.get() == nth) {
                me.picture();
            }
        });
    }

    /// The same, whatever else is asked for.
    fn picture_in_too(&self, seconds: f64) {
        let me = Weak::from(self);
        after(seconds, move || {
            if let Some(me) = me.load() {
                me.picture();
            }
        });
    }

    fn picture(&self) {
        let ivars = self.ivars();
        if ivars.taking.get() {
            return self.picture_in(0.1);
        }
        let Some(web) = web_of(&ivars.id) else { return };
        ivars.taking.set(true);
        let (width, height) = (ivars.width.get(), ivars.height.get());
        // Held weakly: a page that hangs never answers, and what waits for it must not keep it.
        let me = Weak::from(self);
        let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            let Some(me) = me.load() else { return };
            me.ivars().taking.set(false);
            // SAFETY: WebKit's image, or null.
            if let Some(png) = unsafe { image.as_ref() }.and_then(png_of) {
                me.ivars().drawn.set(true);
                (me.ivars().tell)(LiveViewEvent::Picture { png, width, height });
            }
        });
        // SAFETY: on the main thread, and the block outlives the call.
        unsafe { web.takeSnapshotWithConfiguration_completionHandler(None, &done) };
    }

    /// Asks whether the page still answers, over and over: one that hangs is let go, which is what ends its process.
    fn watch(&self) {
        let me = Weak::from(self);
        after(ASKED_EVERY, move || {
            let Some(me) = me.load() else { return };
            let ivars = me.ivars();
            let Some(web) = web_of(&ivars.id) else { return };
            if ivars.unanswered.get() >= UNANSWERED {
                return stop(&ivars.id, &me);
            }
            ivars.unanswered.set(ivars.unanswered.get() + 1);
            let asked = Weak::from(&*me);
            let answered = RcBlock::new(move |_: *mut AnyObject, _: *mut NSError| {
                if let Some(me) = asked.load() {
                    me.ivars().unanswered.set(0);
                }
            });
            let mtm = MainThreadMarker::from(&*me);
            // SAFETY: on the main thread; the guard's world is one the page can't reach.
            unsafe { web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(ns_string!("return 1"), None, None, &guard_world(mtm), Some(&answered)) };
            me.watch();
        });
    }
}

fn png_of(image: &NSImage) -> Option<String> {
    let rep = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    // SAFETY: no properties are given.
    let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(base64::engine::general_purpose::STANDARD.encode(png.to_vec()))
}

fn guard_world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    unsafe { WKContentWorld::worldWithName(ns_string!("lantern-widget-guard"), mtm) }
}

// ---- Making one ---------------------------------------------------------------------------------------------------------

/// A store that keeps nothing and sends what would leave this Mac to a proxy that isn't there. None when it can't be had:
/// the proxy came with macOS 14.
fn sealed_store(port: u16, mtm: MainThreadMarker) -> Option<Retained<WKWebsiteDataStore>> {
    // Looked up by name: linked to, Lantern wouldn't open at all on an older macOS.
    // SAFETY: Network's own signatures (nw/proxy_config.h, nw/endpoint.h); each made object comes owned.
    unsafe {
        let find = |name: &std::ffi::CStr| NonNull::new(libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()));
        let endpoint: unsafe extern "C" fn(*const c_char, *const c_char) -> *mut AnyObject = std::mem::transmute(find(c"nw_endpoint_create_host")?.as_ptr());
        let socks: unsafe extern "C" fn(*mut AnyObject) -> *mut AnyObject = std::mem::transmute(find(c"nw_proxy_config_create_socksv5")?.as_ptr());
        let failover: unsafe extern "C" fn(*mut AnyObject, bool) = std::mem::transmute(find(c"nw_proxy_config_set_failover_allowed")?.as_ptr());
        let port = std::ffi::CString::new(port.to_string()).ok()?;
        let endpoint = Retained::from_raw(endpoint(c"127.0.0.1".as_ptr(), port.as_ptr()))?;
        let proxy = Retained::from_raw(socks(Retained::as_ptr(&endpoint) as *mut _))?;
        failover(Retained::as_ptr(&proxy) as *mut _, false);
        let store = WKWebsiteDataStore::nonPersistentDataStore(mtm);
        if !store.respondsToSelector(sel!(setProxyConfigurations:)) {
            return None;
        }
        let _: () = msg_send![&store, setProxyConfigurations: &*NSArray::from_retained_slice(&[proxy])];
        Some(store)
    }
}

/// The sealed web view, or none: when any of the seals can't be put on, nothing is drawn at all.
#[allow(clippy::too_many_arguments)]
fn make(under: Option<&WKWebView>, id: &str, width: f64, zoom: f64, rules: &WKContentRuleList, make: &Make, tell: Tell, mtm: MainThreadMarker) -> Option<View> {
    let store = sealed_store(make.proxy_port, mtm)?;
    let keeper = mtm.alloc::<Keeper>().set_ivars(KeeperIvars {
        id: id.to_string(),
        tell,
        width: Cell::new(width),
        height: Cell::new(120.0),
        zoom: Cell::new(zoom),
        loading: Cell::new(false),
        frame: RefCell::new(None),
        drawn: Cell::new(false),
        placed: Cell::new(false),
        pictures: Cell::new(0),
        taking: Cell::new(false),
        unanswered: Cell::new(0),
        log: RefCell::default(),
    });
    // SAFETY: plain set-up of objects just made, on the main thread.
    unsafe {
        let keeper: Retained<Keeper> = msg_send![super(keeper), init];
        let config = WKWebViewConfiguration::new(mtm);
        config.setWebsiteDataStore(&store);
        let content = config.userContentController();
        content.addContentRuleList(rules);
        let world = guard_world(mtm);
        let add = |source: &str, world: &WKContentWorld| {
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(mtm.alloc(), &NSString::from_str(source), WKUserScriptInjectionTime::AtDocumentStart, false, world);
            content.addUserScript(&script);
        };
        add(&super::take_away(), &WKContentWorld::pageWorld(mtm));
        add(&super::stay_here(), &world);
        add(REPORTS, &world);
        content.addScriptMessageHandler_contentWorld_name(ProtocolObject::from_ref(&*keeper), &world, ns_string!("lanternView"));

        let prefs = config.preferences();
        if !crate::artifacts::macos::switch_off(Retained::as_ptr(&prefs) as *mut AnyObject) {
            return None;
        }
        prefs.setJavaScriptCanOpenWindowsAutomatically(false);
        prefs.setFraudulentWebsiteWarningEnabled(false);
        prefs.setElementFullscreenEnabled(false);
        prefs.setTextInteractionEnabled(false);
        if make.runs_unseen {
            prefs.setInactiveSchedulingPolicy(WKInactiveSchedulingPolicy::None);
        }
        config.setMediaTypesRequiringUserActionForPlayback(WKAudiovisualMediaTypes::All);
        config.setAllowsAirPlayForMediaPlayback(false);
        // NSWritingToolsBehaviorNone. (macOS 15.)
        if config.respondsToSelector(sel!(setWritingToolsBehavior:)) {
            let _: () = msg_send![&config, setWritingToolsBehavior: -1isize];
        }

        let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(width * zoom, 120.0 * zoom));
        let web = mtm.alloc::<ViewWeb>().set_ivars(ViewWebIvars { under: under.map(Weak::from).unwrap_or_default() });
        let web: Retained<ViewWeb> = msg_send![super(web), initWithFrame: frame, configuration: &*config];
        web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*keeper)));
        web.setUIDelegate(Some(ProtocolObject::from_ref(&*keeper)));
        web.setAllowsLinkPreview(false);
        web.setAllowsBackForwardNavigationGestures(false);
        web.setAllowsMagnification(false);
        web.setPageZoom(zoom);
        // The card's own ground shows through it. (wry does the same for a clear window.)
        let _: () = msg_send![&web, setValue: &*NSNumber::new_bool(false), forKey: ns_string!("drawsBackground")];

        let clip = NSView::initWithFrame(mtm.alloc(), frame);
        clip.setClipsToBounds(true);
        clip.addSubview(&web);
        Some(View { web, clip, keeper })
    }
}

impl View {
    /// The web view as big as its page.
    fn size(&self) {
        let k = self.keeper.ivars();
        let size = NSSize::new(k.width.get() * k.zoom.get(), k.height.get() * k.zoom.get());
        self.web.setFrameSize(size);
        if !k.placed.get() {
            self.clip.setFrameSize(size);
            self.web.setFrameOrigin(NSPoint::new(0.0, 0.0));
        } else {
            // Grown while it is used: its top stays where it is.
            let shown = self.clip.frame().size.height;
            self.web.setFrameOrigin(NSPoint::new(0.0, shown - size.height));
        }
    }
}

impl Drop for View {
    /// Its process is ended outright: one in an endless loop outlives its web view, and would go on using the Mac.
    fn drop(&mut self) {
        // SAFETY: the main thread, where all of this lives.
        unsafe {
            self.web.stopLoading();
            self.web.setNavigationDelegate(None);
            self.web.setUIDelegate(None);
            // It keeps its handler, which would keep this.
            self.web.configuration().userContentController().removeAllScriptMessageHandlers();
        }
        self.clip.removeFromSuperview();
        // Without it, WebKit ends the process itself once the web view above is let go, though not always one in a loop: that
        // one would use the Mac until Lantern quits. It reaches nothing either way.
        // SAFETY: private, so only if it is there; it takes nothing and gives nothing.
        unsafe {
            if self.web.respondsToSelector(sel!(_killWebContentProcessAndResetState)) {
                let _: () = msg_send![&self.web, _killWebContentProcessAndResetState];
            }
        }
    }
}

// ---- What the window asks -----------------------------------------------------------------------------------------------

fn with<T>(id: &str, work: impl FnOnce(&View) -> T) -> Option<T> {
    VIEWS.with_borrow(|views| views.iter().find(|v| v.keeper.ivars().id == id).map(work))
}

/// The web view of `id`, for the tests to ask things of.
pub fn web_of(id: &str) -> Option<Retained<WKWebView>> {
    with(id, |view| view.web.clone().into_super())
}

/// The widget's frame, and what was asked of the view and answered.
pub fn frame_of(id: &str) -> Option<Retained<WKFrameInfo>> {
    with(id, |view| view.keeper.ivars().frame.borrow().clone()).flatten()
}

pub fn log_of(id: &str) -> Vec<String> {
    with(id, |view| view.keeper.ivars().log.borrow().clone()).unwrap_or_default()
}

/// Takes a view out of what is kept. Dropped by who asked, with nothing borrowed: WebKit may call back from it.
fn take(id: &str) -> Option<View> {
    VIEWS.with_borrow_mut(|views| views.iter().position(|v| v.keeper.ivars().id == id).map(|at| views.remove(at)))
}

fn stop(id: &str, keeper: &Keeper) {
    // One of the same name may have taken its place.
    if with(id, |view| std::ptr::eq(&*view.keeper, keeper)) != Some(true) {
        return;
    }
    let tell = keeper.ivars().tell.clone();
    drop(take(id));
    tell(LiveViewEvent::Stopped);
}

/// `main` as the window's web view: null in the tests.
fn under(main: *mut c_void) -> Option<Retained<WKWebView>> {
    // SAFETY: on macOS Tauri gives the window's live WKWebView.
    unsafe { Retained::retain(main as *mut WKWebView) }
}

pub fn draw(main: *mut c_void, id: String, source: String, style: String, width: f64, tell: Tell) {
    draw_as(main, id, source, style, width, tell, Make::default())
}

pub fn draw_as(main: *mut c_void, id: String, source: String, style: String, width: f64, tell: Tell, how: Make) {
    let Some(mtm) = MainThreadMarker::new() else { return tell(LiveViewEvent::Stopped) };
    let nth = ASKED.with_borrow_mut(|asked| {
        let nth = asked.values().max().unwrap_or(&0) + 1;
        asked.insert(id.clone(), nth);
        nth
    });
    let main = under(main);
    let rules = how.rules;
    let build = move |list: Option<&WKContentRuleList>| {
        if ASKED.with_borrow(|asked| asked.get(&id) != Some(&nth)) {
            return;
        }
        ASKED.with_borrow_mut(|asked| asked.remove(&id));
        drop(take(&id));
        let zoom = main.as_ref().map_or(1.0, |m| unsafe { m.pageZoom() });
        let view = list.and_then(|list| make(main.as_deref(), &id, width, zoom, list, &how, tell.clone(), mtm));
        let Some(view) = view else {
            eprintln!("[live view] a seal couldn't be put on: the view is shown as words");
            return tell(LiveViewEvent::Unsealed);
        };
        if let Some(parent) = main.as_deref().and_then(|m| unsafe { m.superview() }) {
            view.clip.setFrameOrigin(NSPoint::new(OUT_OF_SIGHT, 0.0));
            parent.addSubview_positioned_relativeTo(&view.clip, NSWindowOrderingMode::Below, main.as_deref().map(|m| m.as_super()));
        }
        let (web, keeper) = (view.web.clone(), view.keeper.clone());
        let gone = VIEWS.with_borrow_mut(|views| {
            views.push(view);
            // Never the one being used.
            (views.len() > MOST_KEPT).then(|| views.iter().position(|v| !v.keeper.ivars().placed.get()).map(|at| views.remove(at))).flatten()
        });
        if let Some(gone) = gone {
            let tell = gone.keeper.ivars().tell.clone();
            drop(gone);
            tell(LiveViewEvent::Gone);
        }
        keeper.ivars().loading.set(true);
        unsafe { web.loadHTMLString_baseURL(&NSString::from_str(&super::document(&source, &style)), None) };
        keeper.watch();
        let me = Weak::from(&*keeper);
        after(DRAWN_WITHIN, move || {
            if let Some(me) = me.load().filter(|k| !k.ivars().drawn.get()) {
                stop(&me.ivars().id, &me);
            }
        });
    };
    if let Some(list) = RULES.with_borrow(|known| known.get(rules).cloned()) {
        return build(Some(&list));
    }
    let Some(store) = (unsafe { WKContentRuleListStore::defaultStore(mtm) }) else { return build(None) };
    let build = Cell::new(Some(build));
    let done = RcBlock::new(move |list: *mut WKContentRuleList, _: *mut NSError| {
        // SAFETY: WebKit's list, or null. It calls back on the main thread.
        let list = unsafe { Retained::retain(list) };
        if let Some(list) = &list {
            RULES.with_borrow_mut(|known| known.insert(rules, list.clone()));
        }
        if let Some(build) = build.take() {
            build(list.as_deref());
        }
    });
    unsafe { store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(Some(ns_string!("lantern-live-view")), Some(&NSString::from_str(rules)), Some(&done)) };
}

/// Puts `id` over its picture. False when it has no web view.
pub fn place(main: *mut c_void, id: &str, at: Place) -> bool {
    let Some(main) = under(main) else { return false };
    // The latest used goes last, so it is the last to be let go.
    let Some(view) = take(id) else { return false };
    let Some(parent) = (unsafe { main.superview() }) else { return false };
    let k = view.keeper.ivars();
    let zoom = unsafe { main.pageZoom() };
    if k.width.replace(at.width) != at.width || k.zoom.replace(zoom) != zoom {
        unsafe { view.web.setPageZoom(zoom) };
    }
    let shown = NSRect::new(NSPoint::new(at.x * zoom, (at.y + at.from) * zoom), NSSize::new(at.width * zoom, (at.to - at.from) * zoom));
    // A web view counts down from its top, as a page does; what holds it may not.
    view.clip.setFrame(main.convertRect_toView(shown, Some(&parent)));
    let tall = k.height.get() * zoom;
    view.web.setFrame(NSRect::new(NSPoint::new(0.0, shown.size.height - tall + at.from * zoom), NSSize::new(at.width * zoom, tall)));
    if !k.placed.replace(true) {
        parent.addSubview_positioned_relativeTo(&view.clip, NSWindowOrderingMode::Above, Some(main.as_super()));
    }
    VIEWS.with_borrow_mut(|views| views.push(view));
    true
}

pub fn away(id: &str) {
    with(id, |view| {
        if view.keeper.ivars().placed.replace(false) {
            // As it is left: what moves by itself was never pressed, so no picture of it was asked for.
            view.keeper.picture();
            view.clip.removeFromSuperview();
        }
    });
}

pub fn let_go(id: Option<&str>) {
    let gone: Vec<View> = match id {
        Some(id) => {
            ASKED.with_borrow_mut(|asked| asked.remove(id));
            take(id).into_iter().collect()
        }
        None => {
            ASKED.with_borrow_mut(|asked| asked.clear());
            VIEWS.with_borrow_mut(std::mem::take)
        }
    };
    drop(gone);
}
