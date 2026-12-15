//! Closing a live session the way `ajan-oturumu --kapat` does: ask Claude for a handoff note
//! in `<project>/.ajan-ortami/DEVIR.md`, wait for its `DEVIR-TAMAM` line, then `/exit`.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::claude::{claude_dir, pid_alive};
use crate::i18n::t;
use crate::term;

const NOTE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const EXIT_TIMEOUT: Duration = Duration::from_secs(25);
const HEADER_TR: &str = "# Devir Notları\n\nŞef ve alt ajanlar bu dosyanın SONUNA ekler. En yeni girdi en altta.\n";
const HEADER_EN: &str = "# Handoff Notes\n\nThe lead and its subagents append to the END of this file. Newest entry last.\n";

#[derive(Default)]
pub struct Closing(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Closing {
    pub fn cancel(&self, sid: &str) -> bool {
        match self.0.lock().unwrap().get(sid) {
            Some(f) => {
                f.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }
}

#[derive(Clone, Serialize)]
struct Progress<'a> {
    sid: &'a str,
    /// sent · writing · exiting · closed · error · cancelled
    phase: &'a str,
    message: String,
    note: Option<String>,
    file: Option<String>,
}

pub struct Job {
    pub sid: String,
    pub pid: i32,
    pub tty: String,
    pub cwd: String,
    pub title: String,
    pub note: bool,
}

fn status_of(pid: i32) -> Option<String> {
    let s = fs::read_to_string(claude_dir().join("sessions").join(format!("{pid}.json"))).ok()?;
    let v: serde_json::Value = serde_json::from_str(&s).ok()?;
    v.get("status").and_then(|x| x.as_str()).map(str::to_string)
}

fn busy(status: &str) -> bool {
    let s = status.to_ascii_lowercase();
    ["busy", "shell", "run", "work", "stream"].iter().any(|k| s.contains(k))
}

fn waiting(status: &str) -> bool {
    let s = status.to_ascii_lowercase();
    ["wait", "permission", "input", "block", "ask"].iter().any(|k| s.contains(k))
}

fn markers(file: &Path) -> usize {
    fs::read_to_string(file).map(|s| s.lines().filter(|l| l.starts_with("DEVIR-TAMAM")).count()).unwrap_or(0)
}

/// The newest entry: from the last `## ` heading before the last DEVIR-TAMAM line to the end.
fn last_note(file: &Path) -> Option<String> {
    let s = fs::read_to_string(file).ok()?;
    let end = s.rfind("\nDEVIR-TAMAM").map(|i| i + 1).or_else(|| s.starts_with("DEVIR-TAMAM").then_some(0))?;
    let start = s[..end].rfind("\n## ").map(|i| i + 1).unwrap_or(0);
    Some(s[start..].trim().to_string())
}

pub fn latest(cwd: &Path) -> Option<String> {
    last_note(&cwd.join(".ajan-ortami").join("DEVIR.md"))
}

/// `.ajan-ortami/DEVIR.md` with the usual header; kept out of git like ajan-oturumu does.
fn prepare(cwd: &Path) -> Result<PathBuf, String> {
    let dir = cwd.join(".ajan-ortami");
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let file = dir.join("DEVIR.md");
    if !file.exists() {
        fs::write(&file, t(HEADER_TR, HEADER_EN)).map_err(|e| e.to_string())?;
    }
    let info = cwd.join(".git").join("info");
    if info.is_dir() {
        let ex = info.join("exclude");
        let cur = fs::read_to_string(&ex).unwrap_or_default();
        if !cur.lines().any(|l| l.trim() == ".ajan-ortami/" || l.trim() == ".ajan-ortami") {
            let sep = if cur.is_empty() || cur.ends_with('\n') { "" } else { "\n" };
            let _ = fs::write(&ex, format!("{cur}{sep}.ajan-ortami/\n"));
        }
    }
    Ok(file)
}

fn prompt(file: &Path, title: &str, sid: &str) -> String {
    if crate::i18n::en() {
        return format!(
            "[KAPANIŞ] MAGI Board is closing this session. Start no new work; stop any running subagents or have them write their handoff notes. \
             Append this session's handoff note to the END of {file} (append only, leave other entries alone). Format: \
             a '## <YYYY-MM-DD HH:MM> · {title} ({sid})' heading, then **Done:**, **Changed files:**, **Open items:**, **Next:** lines \
             (concrete enough for a new session to continue from this note). Last, on a line of its own, write 'DEVIR-TAMAM <YYYY-MM-DD HH:MM>'. Do nothing after that.",
            file = file.display(),
            title = title.replace(['\'', '\n'], " "),
            sid = &sid[..sid.len().min(8)],
        );
    }
    format!(
        "[KAPANIŞ] MAGI Board bu oturumu kapatıyor. Yeni iş başlatma; çalışan alt ajanların varsa durdur ya da devir notlarını yazdır. \
         Bu oturumun devir notunu {file} dosyasının SONUNA ekle (yalnızca ekle, başka girdilere dokunma). Biçim: \
         '## <YYYY-MM-DD HH:MM> · {title} ({sid})' başlığı, ardından **Yapılanlar:**, **Değişen dosyalar:**, **Yarım kalanlar:**, **Sıradaki:** satırları \
         (yeni bir oturumun bu nottan devam edebileceği kadar somut yaz). En son ayrı bir satıra 'DEVIR-TAMAM <YYYY-MM-DD HH:MM>' yaz. Bundan sonra başka bir şey yapma.",
        file = file.display(),
        title = title.replace(['\'', '\n'], " "),
        sid = &sid[..sid.len().min(8)],
    )
}

pub fn run(app: AppHandle, closing: Arc<Closing>, job: Job) {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut m = closing.0.lock().unwrap();
        if m.contains_key(&job.sid) {
            return;
        }
        m.insert(job.sid.clone(), cancel.clone());
    }
    let emit = |phase: &str, message: String, note: Option<String>, file: Option<String>| {
        let _ = app.emit("close-progress", Progress { sid: &job.sid, phase, message, note, file });
    };
    let result = steps(&job, &cancel, &emit);
    match result {
        Ok(()) => {}
        Err(e) if cancel.load(Ordering::Relaxed) => emit("cancelled", e, None, None),
        Err(e) => emit("error", e, None, None),
    }
    closing.0.lock().unwrap().remove(&job.sid);
}

fn steps(job: &Job, cancel: &AtomicBool, emit: &dyn Fn(&str, String, Option<String>, Option<String>)) -> Result<(), String> {
    let stop = || -> Result<(), String> {
        if cancel.load(Ordering::Relaxed) {
            Err(t("Kapanış iptal edildi; oturum açık bırakıldı", "Close cancelled; the session was left open").into())
        } else {
            Ok(())
        }
    };
    let status = status_of(job.pid).unwrap_or_default();
    if !pid_alive(job.pid) {
        return Err(t("Oturum zaten kapalı", "The session is already closed").into());
    }
    if waiting(&status) {
        return Err(t("Oturum onay bekliyor: önce onay panelinden cevapla", "The session is waiting for approval: answer it in the approval panel first").into());
    }

    let mut note = None;
    let mut file_s = None;
    if job.note {
        let file = prepare(Path::new(&job.cwd))?;
        file_s = Some(file.display().to_string());
        let before = markers(&file);
        term::send_text(&job.tty, &prompt(&file, &job.title, &job.sid), true)?;
        emit("sent", t("Kapanış mesajı gönderildi, Claude devir notunu yazıyor…", "Close message sent, Claude is writing the handoff note…").into(), None, file_s.clone());

        let t0 = Instant::now();
        let mut last = Instant::now();
        loop {
            stop()?;
            if !pid_alive(job.pid) {
                return Err(t("Oturum devir notu bitmeden kapandı", "The session closed before the handoff note was done").into());
            }
            if markers(&file) > before {
                break;
            }
            if t0.elapsed() > NOTE_TIMEOUT {
                return Err(t("Süre doldu (15 dk): devir notu yazılmadı, oturum açık bırakıldı", "Timed out (15 min): no handoff note was written, the session was left open").into());
            }
            if last.elapsed() > Duration::from_secs(5) {
                last = Instant::now();
                let st = status_of(job.pid).unwrap_or_default();
                let msg = if waiting(&st) {
                    t("Claude onay bekliyor: onay panelinden cevapla", "Claude is waiting for approval: answer it in the approval panel").to_string()
                } else {
                    if crate::i18n::en() { format!("Writing the handoff note… {} s", t0.elapsed().as_secs()) } else { format!("Devir notu yazılıyor… {} sn", t0.elapsed().as_secs()) }
                };
                emit("writing", msg, None, file_s.clone());
            }
            std::thread::sleep(Duration::from_millis(1000));
        }
        note = last_note(&file);
        emit("writing", t("Devir notu yazıldı, Claude'un yanıtını bitirmesi bekleniyor…", "Handoff note written, waiting for Claude to finish its reply…").into(), note.clone(), file_s.clone());

        // let the turn finish, so /exit is not queued behind it
        let t1 = Instant::now();
        let mut idle_since: Option<Instant> = None;
        while t1.elapsed() < Duration::from_secs(120) {
            stop()?;
            let st = status_of(job.pid).unwrap_or_default();
            if busy(&st) || waiting(&st) {
                idle_since = None;
            } else if idle_since.get_or_insert_with(Instant::now).elapsed() > Duration::from_millis(1500) {
                break;
            }
            std::thread::sleep(Duration::from_millis(400));
        }
    } else if busy(&status) {
        return Err(t("Oturum çalışıyor: notsuz kapatmak için önce boşta olmasını bekle", "The session is working: wait until it is idle to close without a note").into());
    }

    stop()?;
    emit("exiting", t("/exit gönderiliyor…", "Sending /exit…").into(), note.clone(), file_s.clone());
    term::send_text(&job.tty, "/exit", true)?;
    let t2 = Instant::now();
    let mut resent = false;
    while pid_alive(job.pid) {
        if t2.elapsed() > Duration::from_secs(8) && !resent {
            // the slash menu may have eaten the first Enter
            let _ = term::send_keys(&job.tty, "enter");
            resent = true;
        }
        if t2.elapsed() > EXIT_TIMEOUT {
            return Err(t("/exit gönderildi ama oturum kapanmadı; iTerm'de kontrol et", "/exit was sent but the session did not close; check it in iTerm").into());
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    let msg = if job.note {
        t("Devir notu yazıldı, oturum kapandı", "Handoff note written, session closed")
    } else {
        t("Oturum kapandı", "Session closed")
    };
    emit("closed", msg.into(), note, file_s);
    Ok(())
}

