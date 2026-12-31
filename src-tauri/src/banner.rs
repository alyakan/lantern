//! Lantern's macOS notifications, straight through UserNotifications: one posted with the id of another takes its place, those
//! of one group are stacked together in Notification Center, one can be taken down, and one can carry a picture. (Tauri's
//! notification plugin has none of these on the Mac: it posts a title and a body, each a new banner.) What they say is decided
//! in the window (src/lib/banner.ts), and so is what a click or a button on one does: here it is only passed on, with the token
//! of that very posting, so the window can tell an old one. They make no sound. macOS draws them, with the app's own icon.

use serde::{Deserialize, Serialize};

/// `Decide`: Allow and Deny. `Deny`: only that, on a request the notification can't show all of.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Buttons {
    Decide,
    Deny,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Banner {
    pub id: String,
    pub group: String,
    pub title: String,
    pub body: String,
    /// This posting of it, given back with a click or a button.
    pub token: String,
    pub buttons: Option<Buttons>,
}

/// The user clicked a notification ("open"), or its "allow" or "deny".
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Pressed {
    pub id: String,
    pub token: String,
    pub action: &'static str,
}

/// Lets notifications show while Lantern is in front too (the window decides which ones are worth it), and tells `on_press` of
/// each click and button. Asks the user's permission, which macOS shows the first time only. Call once, at launch.
pub fn init(on_press: impl Fn(Pressed) + Send + Sync + 'static) {
    #[cfg(target_os = "macos")]
    mac::init(Box::new(on_press));
    #[cfg(not(target_os = "macos"))]
    let _ = on_press;
}

/// Posts a notification; nothing shows when the user hasn't allowed them. `jpeg`: a picture to show in it.
pub fn post(banner: &Banner, jpeg: Option<&[u8]>) {
    #[cfg(target_os = "macos")]
    mac::post(banner, jpeg);
    #[cfg(not(target_os = "macos"))]
    let _ = (banner, jpeg);
}

/// Takes down the notifications with these ids.
pub fn clear(ids: &[String]) {
    #[cfg(target_os = "macos")]
    mac::clear(ids);
    #[cfg(not(target_os = "macos"))]
    let _ = ids;
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{Banner, Buttons, Pressed};
    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread};
    use objc2_foundation::{ns_string, NSArray, NSBundle, NSDictionary, NSError, NSSet, NSString, NSURL};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationAction, UNNotificationActionOptions, UNNotificationAttachment, UNNotificationCategory,
        UNNotificationCategoryOptions, UNNotificationDefaultActionIdentifier, UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNUserNotificationCenter,
        UNUserNotificationCenterDelegate,
    };
    use std::io::Write;
    use std::path::PathBuf;
    use std::sync::OnceLock;

    const DECIDE: &str = "lantern_decide";
    const REFUSE: &str = "lantern_refuse";
    const ALLOW: &str = "allow";
    const DENY: &str = "deny";

    static ON_PRESS: OnceLock<Box<dyn Fn(Pressed) + Send + Sync>> = OnceLock::new();

    define_class!(
        // SAFETY: NSObject has no subclassing requirements, and Front has no state and no Drop.
        #[unsafe(super(NSObject))]
        #[name = "LanternBannerDelegate"]
        struct Front;

        unsafe impl NSObjectProtocol for Front {}

        unsafe impl UNUserNotificationCenterDelegate for Front {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(&self, _center: &UNUserNotificationCenter, _notification: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
                done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
                if let (Some(pressed), Some(tell)) = (pressed(response), ON_PRESS.get()) {
                    tell(pressed);
                }
                done.call(());
            }
        }
    );

    /// What was pressed, or None for anything that is neither a click nor one of our buttons (a dismissal).
    fn pressed(response: &UNNotificationResponse) -> Option<Pressed> {
        let action = response.actionIdentifier();
        let action = match action.to_string().as_str() {
            ALLOW => ALLOW,
            DENY => DENY,
            // SAFETY: a constant of the framework.
            _ if *action == *unsafe { UNNotificationDefaultActionIdentifier } => "open",
            _ => return None,
        };
        let request = response.notification().request();
        let token = request.content().userInfo().objectForKey(ns_string!("token"))?.downcast::<NSString>().ok()?;
        Some(Pressed { id: request.identifier().to_string(), token: token.to_string(), action })
    }

    /// The notification center, or None outside an app bundle (`tauri dev`, tests), where asking for it throws.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        let bundle = NSBundle::mainBundle();
        (bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")).then(UNUserNotificationCenter::currentNotificationCenter)
    }

    pub fn init(on_press: Box<dyn Fn(Pressed) + Send + Sync>) {
        let Some(center) = center() else { return };
        let _ = ON_PRESS.set(on_press);
        // Neither brings Lantern forward. On a locked Mac both ask for its password first.
        let button = |id: &str, title: &str, options| UNNotificationAction::actionWithIdentifier_title_options(&NSString::from_str(id), &NSString::from_str(title), options);
        let allow = button(ALLOW, "Allow", UNNotificationActionOptions::AuthenticationRequired);
        let deny = button(DENY, "Deny", UNNotificationActionOptions::AuthenticationRequired);
        let category = |id: &str, actions: &[Retained<UNNotificationAction>]| {
            UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(&NSString::from_str(id), &NSArray::from_retained_slice(actions), &NSArray::new(), UNNotificationCategoryOptions::empty())
        };
        center.setNotificationCategories(&NSSet::from_retained_slice(&[category(REFUSE, std::slice::from_ref(&deny)), category(DECIDE, &[allow, deny])]));
        let front: Retained<Front> = unsafe { msg_send![Front::alloc(), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*front)));
        // The center holds its delegate weakly, and this one is for as long as the app runs.
        std::mem::forget(front);
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &RcBlock::new(|_: Bool, error: *mut NSError| complain(error)));
    }

    pub fn post(banner: &Banner, jpeg: Option<&[u8]>) {
        let Some(center) = center() else { return };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&banner.title));
        content.setBody(&NSString::from_str(&banner.body));
        content.setThreadIdentifier(&NSString::from_str(&banner.group));
        let info = NSDictionary::from_slices(&[ns_string!("token")], &[&*NSString::from_str(&banner.token)]);
        // SAFETY: a dictionary of strings, which is a property list.
        unsafe { content.setUserInfo(info.cast_unchecked()) };
        if let Some(buttons) = banner.buttons {
            content.setCategoryIdentifier(&NSString::from_str(match buttons {
                Buttons::Decide => DECIDE,
                Buttons::Deny => REFUSE,
            }));
        }
        let mut file = None;
        if let Some((picture, path)) = jpeg.and_then(attachment) {
            content.setAttachments(&NSArray::from_retained_slice(&[picture]));
            file = Some(path);
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&banner.id), &content, None);
        let added = RcBlock::new(move |error: *mut NSError| {
            complain(error);
            // Posted, macOS has moved the picture into its own store; refused, it is still ours to delete.
            if let Some(path) = &file {
                let _ = std::fs::remove_file(path);
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&added));
    }

    pub fn clear(ids: &[String]) {
        let Some(center) = center() else { return };
        let ids: Vec<_> = ids.iter().map(|id| NSString::from_str(id)).collect();
        center.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&ids));
    }

    /// The picture as macOS takes it, a file, and where that is until macOS moves it into its own store.
    fn attachment(jpeg: &[u8]) -> Option<(Retained<UNNotificationAttachment>, PathBuf)> {
        let mut random = [0u8; 8];
        getrandom::fill(&mut random).ok()?;
        let path = std::env::temp_dir().join(format!("lantern-banner-{:016x}.jpg", u64::from_ne_bytes(random)));
        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?));
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).ok()?;
        let written = file.write_all(jpeg).is_ok();
        let made = written.then(|| unsafe { UNNotificationAttachment::attachmentWithIdentifier_URL_options_error(&NSString::from_str("picture"), &url, None) });
        let Some(Ok(picture)) = made else {
            let _ = std::fs::remove_file(&path);
            return None;
        };
        Some((picture, path))
    }

    fn complain(error: *mut NSError) {
        // SAFETY: macOS passes a valid error or nil.
        if let Some(error) = unsafe { error.as_ref() } {
            eprintln!("notification: {}", error.localizedDescription());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outside_an_app_bundle_nothing_is_posted_and_nothing_throws() {
        init(|_| {});
        post(&Banner { id: "chat:a".into(), group: "/p".into(), title: "Login form finished".into(), body: "Tests pass".into(), token: "t".into(), buttons: Some(Buttons::Decide) }, Some(b"not a picture"));
        clear(&["chat:a".into()]);
    }
}
