mod claude;
mod handoff;
mod i18n;
mod term;

use std::sync::Arc;

use tauri::State;

type Store = Arc<claude::Store>;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_sessions(store: State<'_, Store>) -> Result<Vec<claude::Session>, String> {
    let s = store.inner().clone();
    blocking(move || s.sessions()).await
}

#[tauri::command]
async fn session_agents(store: State<'_, Store>, path: String) -> Result<Vec<claude::Agent>, String> {
    let s = store.inner().clone();
    blocking(move || s.agents(&path)).await
}

#[tauri::command]
async fn usage(store: State<'_, Store>) -> Result<claude::UsageReport, String> {
    let s = store.inner().clone();
    blocking(move || s.usage()).await
}

fn valid_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_model(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-._[]".contains(c))
}

/// `claude [--resume <id> [--fork-session]] [--model <m>]`
const HANDOFF_PROMPT_TR: &str = "Bu yeni bir oturum. .ajan-ortami/DEVIR.md dosyasındaki son devir notunu oku, durumu 3-5 satırda özetle ve kaldığın yerden devam et.";
const HANDOFF_PROMPT_EN: &str = "This is a new session. Read the last handoff note in .ajan-ortami/DEVIR.md, sum up where things stand in 3-5 lines and carry on from there.";

fn claude_command(resume: Option<&str>, model: Option<&str>, fork: bool, handoff: bool) -> Result<String, String> {
    let mut cmd = String::from("claude");
    if let Some(id) = resume {
        if !valid_id(id) {
            return Err(i18n::t("geçersiz oturum kimliği", "invalid session id").into());
        }
        cmd.push_str(&format!(" --resume {id}"));
        if fork {
            cmd.push_str(" --fork-session");
        }
    }
    if let Some(m) = model.filter(|m| !m.is_empty()) {
        if !valid_model(m) {
            return Err(i18n::t("geçersiz model adı", "invalid model name").into());
        }
        cmd.push_str(&format!(" --model {}", term::sh(m)));
    }
    if handoff && resume.is_none() {
        cmd.push_str(&format!(" {}", term::sh(i18n::t(HANDOFF_PROMPT_TR, HANDOFF_PROMPT_EN))));
    }
    Ok(cmd)
}

#[derive(serde::Deserialize)]
struct Launch {
    resume: Option<String>,
    model: Option<String>,
    fork: bool,
    cwd: Option<String>,
    #[serde(default)]
    handoff: bool,
}

#[tauri::command]
async fn start_iterm(launch: Launch) -> Result<(), String> {
    let cmd = claude_command(launch.resume.as_deref(), launch.model.as_deref(), launch.fork, launch.handoff)?;
    if let Some(d) = launch.cwd.as_deref() {
        if !std::path::Path::new(d).is_dir() {
            return Err(if i18n::en() { format!("The session's folder no longer exists: {d}") } else { format!("Oturumun klasörü artık yok: {d}") });
        }
    }
    blocking(move || term::open_iterm(&cmd, launch.cwd.as_deref())).await?
}

#[tauri::command]
async fn focus_tty(tty: String) -> Result<String, String> {
    if !tty.starts_with("/dev/tty") {
        return Err(i18n::t("geçersiz tty", "invalid tty").into());
    }
    blocking(move || term::focus_tty(&tty)).await?
}

#[tauri::command]
async fn send_tty(tty: String, text: String, enter: Option<bool>) -> Result<String, String> {
    if !tty.starts_with("/dev/tty") {
        return Err(i18n::t("geçersiz tty", "invalid tty").into());
    }
    blocking(move || term::send_text(&tty, &text, enter.unwrap_or(true))).await?
}

#[tauri::command]
async fn send_keys(tty: String, keys: String) -> Result<String, String> {
    if !tty.starts_with("/dev/tty") || keys.len() > 6 {
        return Err(i18n::t("geçersiz istek", "invalid request").into());
    }
    blocking(move || term::send_keys(&tty, &keys)).await?
}

#[tauri::command]
async fn screen_tail(tty: String) -> Result<Vec<String>, String> {
    if !tty.starts_with("/dev/tty") {
        return Err(i18n::t("geçersiz tty", "invalid tty").into());
    }
    blocking(move || term::screen_tail(&tty, 40)).await?
}

#[derive(serde::Deserialize)]
struct CloseReq {
    sid: String,
    pid: i32,
    tty: String,
    cwd: String,
    title: String,
    note: bool,
}

/// Starts the close in the background; progress comes as `close-progress` events.
#[tauri::command]
fn close_session(app: tauri::AppHandle, closing: State<'_, Arc<handoff::Closing>>, req: CloseReq) -> Result<(), String> {
    if !req.tty.starts_with("/dev/tty") || req.pid <= 0 {
        return Err(i18n::t("geçersiz oturum", "invalid session").into());
    }
    if !std::path::Path::new(&req.cwd).is_dir() {
        return Err(if i18n::en() { format!("project folder not found: {}", req.cwd) } else { format!("proje klasörü yok: {}", req.cwd) });
    }
    let closing = closing.inner().clone();
    let job = handoff::Job { sid: req.sid, pid: req.pid, tty: req.tty, cwd: req.cwd, title: req.title, note: req.note };
    std::thread::spawn(move || handoff::run(app, closing, job));
    Ok(())
}

/// The newest handoff note of a project, if it has one.
#[tauri::command]
fn handoff_note(cwd: String) -> Option<String> {
    handoff::latest(std::path::Path::new(&cwd))
}

#[tauri::command]
fn cancel_close(closing: State<'_, Arc<handoff::Closing>>, sid: String) -> bool {
    closing.cancel(&sid)
}

/// The UI language: backend messages, menus and prompts to Claude follow it.
#[tauri::command]
fn set_lang(app: tauri::AppHandle, lang: String) {
    i18n::set(&lang);
    if let Some(menu) = app.menu() {
        for (id, tr, en) in [("edit", "Düzen", "Edit"), ("window", "Pencere", "Window")] {
            if let Some(tauri::menu::MenuItemKind::Submenu(sm)) = menu.get(id) {
                let _ = sm.set_text(if i18n::en() { en } else { tr });
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `open -a "MAGI Board" --args --selftest`: check the iTerm permission as the app itself
    if std::env::args().any(|a| a == "--selftest") {
        term::log_error(&format!("selftest {}", term::selftest()));
        return;
    }
    tauri::Builder::default()
        // our own menu: the default one closes the window on ⌘W, which the console uses for tabs
        .menu(|app| {
            use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
            let about = PredefinedMenuItem::about(app, Some("MAGI Board"), None)?;
            let app_menu = Submenu::with_items(
                app,
                "MAGI Board",
                true,
                &[
                    &about,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?;
            let edit = Submenu::with_id_and_items(
                app,
                "edit",
                "Düzen",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?;
            let window = Submenu::with_id_and_items(
                app,
                "window",
                "Pencere",
                true,
                &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::fullscreen(app, None)?],
            )?;
            Menu::with_items(app, &[&app_menu, &edit, &window])
        })
        .manage(Arc::new(handoff::Closing::default()))
        .manage::<Store>(Arc::new(claude::Store::default()))
        .invoke_handler(tauri::generate_handler![
            list_sessions,
            session_agents,
            usage,
            start_iterm,
            focus_tty,
            send_tty,
            send_keys,
            screen_tail,
            close_session,
            cancel_close,
            handoff_note,
            set_lang,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MAGI Board");
}
