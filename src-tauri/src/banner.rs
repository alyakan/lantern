//! Lantern's macOS notifications, straight through UserNotifications: one posted with the id of another takes its place, those
//! of one group are stacked together in Notification Center, one can be taken down, and one can carry a picture. (Tauri's
//! notification plugin has none of these on the Mac: it posts a title and a body, each a new banner.) What they say is decided
//! in the window (src/lib/banner.ts). They make no sound. macOS draws them, with the app's own icon.

use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Banner {
    pub id: String,
    pub group: String,
    pub title: String,
    pub body: String,
}

/// Lets notifications show while Lantern is in front too (the window decides which ones are worth it). Call once, at launch.
pub fn init() {
    #[cfg(target_os = "macos")]
    mac::init();
}

/// Posts a notification, asking the user's permission the first time. `jpeg`: a picture to show in it.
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
    use super::Banner;
    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread};
    use objc2_foundation::{NSArray, NSBundle, NSError, NSString, NSURL};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationAttachment, UNNotificationPresentationOptions, UNNotificationRequest, UNUserNotificationCenter,
        UNUserNotificationCenterDelegate,
    };
    use std::io::Write;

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
        }
    );

    /// The notification center, or None outside an app bundle (`tauri dev`, tests), where asking for it throws.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        let bundle = NSBundle::mainBundle();
        (bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")).then(UNUserNotificationCenter::currentNotificationCenter)
    }

    pub fn init() {
        let Some(center) = center() else { return };
        let front: Retained<Front> = unsafe { msg_send![Front::alloc(), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*front)));
        // The center holds its delegate weakly, and this one is for as long as the app runs.
        std::mem::forget(front);
    }

    pub fn post(banner: &Banner, jpeg: Option<&[u8]>) {
        let Some(center) = center() else { return };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&banner.title));
        content.setBody(&NSString::from_str(&banner.body));
        content.setThreadIdentifier(&NSString::from_str(&banner.group));
        if let Some(picture) = jpeg.and_then(attachment) {
            content.setAttachments(&NSArray::from_retained_slice(&[picture]));
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&banner.id), &content, None);
        // Asks the user the first time only; after that macOS answers at once with what they chose.
        let sender = center.clone();
        let asked = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            if granted.as_bool() {
                sender.addNotificationRequest_withCompletionHandler(&request, Some(&RcBlock::new(|error: *mut NSError| complain(error))));
            } else {
                complain(error);
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &asked);
    }

    pub fn clear(ids: &[String]) {
        let Some(center) = center() else { return };
        let ids: Vec<_> = ids.iter().map(|id| NSString::from_str(id)).collect();
        center.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&ids));
    }

    /// The picture as macOS takes it: a file, which it moves into its own store when the notification is posted.
    fn attachment(jpeg: &[u8]) -> Option<Retained<UNNotificationAttachment>> {
        let mut random = [0u8; 8];
        getrandom::fill(&mut random).ok()?;
        let path = std::env::temp_dir().join(format!("lantern-banner-{:016x}.jpg", u64::from_ne_bytes(random)));
        std::fs::OpenOptions::new().write(true).create_new(true).open(&path).ok()?.write_all(jpeg).ok()?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?));
        let made = unsafe { UNNotificationAttachment::attachmentWithIdentifier_URL_options_error(&NSString::from_str("picture"), &url, None) };
        if made.is_err() {
            let _ = std::fs::remove_file(&path);
        }
        made.ok()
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
        init();
        post(&Banner { id: "chat:a".into(), group: "/p".into(), title: "Login form finished".into(), body: "Tests pass".into() }, Some(b"not a picture"));
        clear(&["chat:a".into()]);
    }
}
