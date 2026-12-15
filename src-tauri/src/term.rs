//! External terminals through AppleScript: bring the iTerm2 (or Terminal.app) tab that hosts a
//! live session to the front by its tty, or open a new iTerm2 window running a command.

use std::process::Command;

fn osascript(script: &str) -> Result<String, String> {
    let out = Command::new("osascript").arg("-e").arg(script).output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        log_error(&err);
        if err.contains("-1743") || err.contains("-1744") || err.contains("Not authorized") {
            open_automation_settings();
            return Err(crate::i18n::t(
                "MAGI Board'un iTerm'i kontrol etme izni yok. Açılan Sistem Ayarları › Gizlilik ve Güvenlik › Otomasyon bölümünde MAGI Board altındaki iTerm'i aç, sonra tekrar dene.",
                "MAGI Board is not allowed to control iTerm. In System Settings › Privacy & Security › Automation (now open), turn on iTerm under MAGI Board, then try again.",
            )
            .into());
        }
        Err(err)
    }
}

fn open_automation_settings() {
    let _ = Command::new("open").arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation").spawn();
}

/// ~/Library/Logs/MAGI Board/magi.log: AppleScript failures, for diagnosing launches.
pub fn log_error(msg: &str) {
    use std::io::Write;
    let Some(home) = std::env::var_os("HOME") else { return };
    let dir = std::path::Path::new(&home).join("Library/Logs/MAGI Board");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("magi.log")) {
        let _ = writeln!(f, "{} {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), msg.replace('\n', " "));
    }
}

/// Can this process drive iTerm2? Used by `--selftest` and the first launch check.
pub fn selftest() -> String {
    match osascript(r#"tell application "iTerm2" to return (count of windows) as text"#) {
        Ok(n) => format!("OK iTerm2 windows={n}"),
        Err(e) => format!("FAIL {e}"),
    }
}

fn app_running(name: &str) -> bool {
    osascript(&format!("application \"{name}\" is running")).is_ok_and(|s| s == "true")
}

/// AppleScript string literal.
fn q(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Single-quoted for the shell.
pub fn sh(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub fn focus_tty(tty: &str) -> Result<String, String> {
    if app_running("iTerm2") {
        let script = format!(
            r#"tell application "iTerm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is {tty} then
          select w
          tell t to select
          tell s to select
          activate
          return "iTerm2"
        end if
      end repeat
    end repeat
  end repeat
end tell
return """#,
            tty = q(tty)
        );
        if osascript(&script)? == "iTerm2" {
            return Ok("iTerm2".into());
        }
    }
    if app_running("Terminal") {
        let script = format!(
            r#"tell application "Terminal"
  repeat with w in windows
    repeat with t in tabs of w
      if tty of t is {tty} then
        set selected of t to true
        set index of w to 1
        activate
        return "Terminal"
      end if
    end repeat
  end repeat
end tell
return """#,
            tty = q(tty)
        );
        if osascript(&script)? == "Terminal" {
            return Ok("Terminal".into());
        }
    }
    Err(if crate::i18n::en() {
        format!("{tty} is not in any iTerm2 / Terminal tab (it may run in VS Code or another terminal)")
    } else {
        format!("{tty} hiçbir iTerm2 / Terminal sekmesinde bulunamadı (VS Code veya başka bir terminalde çalışıyor olabilir)")
    })
}

/// New iTerm2 window: `cd <cwd> && <command>` typed into its shell.
pub fn open_iterm(command: &str, cwd: Option<&str>) -> Result<(), String> {
    let line = match cwd {
        Some(d) => format!("cd {} && {}", sh(d), command),
        None => command.to_string(),
    };
    let script = format!(
        r#"tell application "iTerm2"
  activate
  set w to (create window with default profile)
  tell current session of w to write text {}
end tell"#,
        q(&line)
    );
    osascript(&script).map(|_| ())
}

/// Type `text` (plus Enter) into the iTerm2 / Terminal.app session on `tty`: how the board talks to
/// a live Claude session that runs in another terminal.
pub fn send_text(tty: &str, text: &str, newline: bool) -> Result<String, String> {
    let nl = if newline { "" } else { " newline no" };
    if app_running("iTerm2") {
        let script = format!(
            r#"tell application "iTerm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is {tty} then
          tell s to write text {text}{nl}
          return "iTerm2"
        end if
      end repeat
    end repeat
  end repeat
end tell
return """#,
            tty = q(tty),
            text = q(text),
            nl = nl
        );
        if osascript(&script)? == "iTerm2" {
            return Ok("iTerm2".into());
        }
    }
    if app_running("Terminal") {
        let script = format!(
            r#"tell application "Terminal"
  repeat with w in windows
    repeat with t in tabs of w
      if tty of t is {tty} then
        do script {text} in t
        return "Terminal"
      end if
    end repeat
  end repeat
end tell
return """#,
            tty = q(tty),
            text = q(text)
        );
        if osascript(&script)? == "Terminal" {
            return Ok("Terminal".into());
        }
    }
    Err(if crate::i18n::en() {
        format!("{tty} is not in any iTerm2 / Terminal tab")
    } else {
        format!("{tty} hiçbir iTerm2 / Terminal sekmesinde bulunamadı")
    })
}

/// Press keys in the iTerm2 session on `tty` without Enter (menu choices: "1", "2", …), or only
/// Enter when `keys` is empty.
pub fn send_keys(tty: &str, keys: &str) -> Result<String, String> {
    if !app_running("iTerm2") {
        return Err(crate::i18n::t("tuş göndermek için oturumun iTerm2'de çalışması gerekiyor", "sending keys needs the session to run in iTerm2").into());
    }
    let action = match keys {
        "" | "enter" => "write text \"\"".to_string(),
        "esc" => "write text (ASCII character 27) newline no".to_string(),
        // Ctrl+V: Claude Code reads the image from the clipboard itself
        "ctrlv" => "write text (ASCII character 22) newline no".to_string(),
        "up" => "write text ((ASCII character 27) & \"[A\") newline no".to_string(),
        "down" => "write text ((ASCII character 27) & \"[B\") newline no".to_string(),
        k if k.chars().all(|c| c.is_ascii_digit()) => format!("write text {} newline no", q(k)),
        _ => return Err(crate::i18n::t("desteklenmeyen tuş", "unsupported key").into()),
    };
    let script = format!(
        r#"tell application "iTerm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is {tty} then
          tell s to {action}
          return "iTerm2"
        end if
      end repeat
    end repeat
  end repeat
end tell
return """#,
        tty = q(tty)
    );
    match osascript(&script)?.as_str() {
        "iTerm2" => Ok("iTerm2".into()),
        _ => Err(if crate::i18n::en() { format!("{tty} was not found in iTerm2") } else { format!("{tty} iTerm2'de bulunamadı") }),
    }
}

/// The visible text of the iTerm2 session on `tty`, last `lines` non-empty lines: Claude's own
/// spinner line ("✳ Moseying… (2m 42s · ↓ 14k tokens)") and any question / permission dialog.
pub fn screen_tail(tty: &str, lines: usize) -> Result<Vec<String>, String> {
    if !app_running("iTerm2") {
        return Err(crate::i18n::t("iTerm2 çalışmıyor", "iTerm2 is not running").into());
    }
    let script = format!(
        r#"tell application "iTerm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is {tty} then return contents of s
      end repeat
    end repeat
  end repeat
end tell
return "MAGI::NO_SESSION""#,
        tty = q(tty)
    );
    let text = osascript(&script)?;
    if text == "MAGI::NO_SESSION" {
        return Err(crate::i18n::t("oturum iTerm2'de değil", "the session is not in iTerm2").into());
    }
    let mut out: Vec<String> =
        text.lines().map(|l| l.trim_end().to_string()).filter(|l| !l.trim().is_empty()).collect();
    let n = out.len().saturating_sub(lines);
    Ok(out.split_off(n))
}
