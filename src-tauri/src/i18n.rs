//! The UI language, set by the frontend: messages, menus and the prompts sent to Claude follow it.

use std::sync::atomic::{AtomicBool, Ordering};

static EN: AtomicBool = AtomicBool::new(false);

pub fn set(lang: &str) {
    EN.store(lang == "en", Ordering::Relaxed);
}

pub fn en() -> bool {
    EN.load(Ordering::Relaxed)
}

/// `t("Türkçe", "English")`
pub fn t(tr: &'static str, en: &'static str) -> &'static str {
    if self::en() { en } else { tr }
}
