//! Reads Claude Code's own files under ~/.claude, read-only:
//! - `projects/<encoded cwd>/<session>.jsonl`              session transcripts
//! - `projects/<encoded cwd>/<session>/subagents/agent-*`  subagent transcripts + meta
//! - `sessions/<pid>.json`                                 live CLI processes (status busy / idle …)
//! - `magi/status/<session>.json`                          statusline input (rate limits, context)
//!
//! Transcripts are append-only, so each file is parsed once and then only from its last offset.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

pub fn claude_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    PathBuf::from(home).join(".claude")
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn parse_ts(s: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis())
}

// ── transcript records (only the fields we need; serde skips the rest without allocating) ─────────

#[derive(Deserialize)]
struct Rec {
    #[serde(rename = "type")]
    kind: Option<String>,
    timestamp: Option<String>,
    cwd: Option<String>,
    #[serde(rename = "gitBranch")]
    git_branch: Option<String>,
    version: Option<String>,
    #[serde(rename = "aiTitle")]
    ai_title: Option<String>,
    #[serde(rename = "customTitle")]
    custom_title: Option<String>,
    summary: Option<String>,
    #[serde(rename = "isMeta")]
    is_meta: Option<bool>,
    #[serde(rename = "toolUseResult")]
    tool_use_result: Option<serde::de::IgnoredAny>,
    message: Option<Msg>,
}

#[derive(Deserialize)]
struct Msg {
    id: Option<String>,
    model: Option<String>,
    usage: Option<Usage>,
    content: Option<Content>,
}

#[derive(Deserialize, Default, Clone, Copy)]
struct Usage {
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    output_tokens: u64,
    #[serde(default)]
    cache_read_input_tokens: u64,
    #[serde(default)]
    cache_creation_input_tokens: u64,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Content {
    Text(String),
    Blocks(Vec<Block>),
}

#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: Option<String>,
    id: Option<String>,
    name: Option<String>,
    text: Option<String>,
    input: Option<serde_json::Value>,
    tool_use_id: Option<String>,
}

/// A tool call whose result has not come back yet: what an agent is running, or what it is
/// waiting on the person for (a permission prompt, an AskUserQuestion).
#[derive(Serialize, Clone, Debug, Default)]
pub struct Pending {
    pub id: String,
    pub tool: String,
    pub detail: String,
    pub question: Option<String>,
    pub options: Vec<String>,
    pub since: Option<i64>,
}

/// A one-line, short form of a tool's main argument, for node labels.
fn short_arg(input: &serde_json::Value) -> String {
    let raw = tool_arg(input);
    let line = raw.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    // file paths: keep the last two parts
    let line = if line.starts_with('/') && !line.contains(' ') {
        let parts: Vec<&str> = line.rsplit('/').take(2).collect();
        parts.into_iter().rev().collect::<Vec<_>>().join("/")
    } else {
        line.to_string()
    };
    let mut out: String = line.chars().take(90).collect();
    if line.chars().count() > 90 {
        out.push('…');
    }
    out
}

fn tool_arg(input: &serde_json::Value) -> String {
    for k in ["command", "file_path", "pattern", "url", "query", "description", "prompt", "path"] {
        if let Some(s) = input.get(k).and_then(|v| v.as_str()) {
            return s.to_string();
        }
    }
    String::new()
}

fn pending_of(id: &str, name: &str, input: Option<&serde_json::Value>, ts: Option<i64>) -> Pending {
    let mut p = Pending { id: id.to_string(), tool: name.to_string(), since: ts, ..Default::default() };
    if let Some(input) = input {
        if name == "AskUserQuestion" {
            if let Some(q) = input.pointer("/questions/0") {
                p.question = q.get("question").and_then(|v| v.as_str()).map(String::from);
                p.options = q
                    .get("options")
                    .and_then(|o| o.as_array())
                    .map(|a| a.iter().filter_map(|o| o.get("label").and_then(|l| l.as_str()).map(String::from)).collect())
                    .unwrap_or_default();
            }
        } else {
            p.detail = tool_arg(input).chars().take(300).collect();
        }
    }
    p
}

// ── per-file aggregate ──────────────────────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Copy, Default, Debug)]
pub struct Tokens {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

impl Tokens {
    fn add(&mut self, u: &Usage) {
        self.input += u.input_tokens;
        self.output += u.output_tokens;
        self.cache_read += u.cache_read_input_tokens;
        self.cache_write += u.cache_creation_input_tokens;
    }
    fn add_tokens(&mut self, t: &Tokens) {
        self.input += t.input;
        self.output += t.output;
        self.cache_read += t.cache_read;
        self.cache_write += t.cache_write;
    }
}

/// One assistant turn, kept for the last 8 days so 5 h / 7 d windows can be summed.
#[derive(Clone)]
struct Turn {
    ts: i64,
    model: String,
    usage: Usage,
}

#[derive(Default, Clone)]
struct FileAgg {
    offset: u64,
    size: u64,
    mtime: i64,
    cwd: Option<String>,
    git_branch: Option<String>,
    version: Option<String>,
    title_ai: Option<String>,
    title_custom: Option<String>,
    summary: Option<String>,
    first_prompt: Option<String>,
    last_prompt: Option<String>,
    model: Option<String>,
    first_ts: Option<i64>,
    last_ts: Option<i64>,
    prompts: u32,
    turns: u32,
    tokens: Tokens,
    /// input + cache of the last assistant turn: what is in the context window now.
    context: u64,
    seen_ids: HashSet<String>,
    /// ids of Agent / Task tool calls: how a subagent finds its parent.
    agent_calls: HashSet<String>,
    recent: Vec<Turn>,
    last_tool: Option<String>,
    /// what the last tool call worked on: a command, a file, a pattern …
    last_detail: Option<String>,
    /// unresolved tool calls, oldest first
    pending: Vec<Pending>,
    /// the last assistant record was a thinking block (no text / tool after it yet)
    thinking: bool,
    /// background tasks that reported an end here: task id → completed | failed | killed | stopped
    ended: HashMap<String, String>,
    /// tool_use ids whose result came back (a foreground Agent call ends with its result)
    resolved: HashSet<String>,
}

const KEEP_MS: i64 = 8 * 24 * 3600 * 1000;

/// `<task-id>ID</task-id> … <status>S</status>` pairs in a task-notification (JSON-escaped text).
fn scan_task_ends(line: &str, ended: &mut HashMap<String, String>) {
    let mut rest = line;
    while let Some(i) = rest.find("<task-id>") {
        rest = &rest[i + 9..];
        let Some(j) = rest.find("</task-id>") else { break };
        let id = rest[..j].to_string();
        rest = &rest[j..];
        let next_task = rest.find("<task-id>").unwrap_or(rest.len());
        if let Some(k) = rest[..next_task].find("<status>") {
            let st = &rest[k + 8..];
            if let Some(e) = st.find("</status>") {
                let status = &st[..e];
                if matches!(status, "completed" | "failed" | "killed" | "stopped") {
                    ended.insert(id, status.to_string());
                }
            }
        }
    }
}

/// A subagent that has not ended may still be working on one long tool call (its transcript stays
/// quiet until the call returns): it counts as running while its session lives, up to this long.
const QUIET_MAX_MS: i64 = 30 * 60 * 1000;

/// How a subagent ended, if it did: its own meta, a task-notification, or its Agent call's result.
fn sub_end(meta: &SubMeta, sid: &str, transcripts: &[&FileAgg]) -> Option<String> {
    if meta.finished == Some(true) {
        return Some("completed".into());
    }
    for a in transcripts {
        if let Some(st) = a.ended.get(sid) {
            return Some(st.clone());
        }
        if meta.request_shape.as_deref() != Some("background") {
            if let Some(t) = &meta.tool_use_id {
                if a.resolved.contains(t) {
                    return Some("completed".into());
                }
            }
        }
    }
    None
}

fn first_text(c: &Content) -> Option<String> {
    match c {
        Content::Text(s) => Some(s.clone()),
        Content::Blocks(b) => b.iter().find(|b| b.kind.as_deref() == Some("text")).and_then(|b| b.text.clone()),
    }
}

/// A prompt the person typed, not a command wrapper / caveat / tool result.
fn clean_prompt(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() || t.starts_with('<') || t.starts_with("Caveat:") || t.starts_with("[Request interrupted") {
        return None;
    }
    // whole prompt, paragraphs kept: tidy spaces per line, at most one blank line in a row
    let mut out = String::new();
    let mut blank = false;
    for line in t.lines() {
        let l = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if l.is_empty() {
            blank = !out.is_empty();
            continue;
        }
        if !out.is_empty() {
            out.push_str(if blank { "\n\n" } else { "\n" });
        }
        blank = false;
        out.push_str(&l);
    }
    Some(out.chars().take(8000).collect())
}

/// A prompt as a one-line title.
fn one_line(s: &str, n: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() > n {
        one.chars().take(n - 1).chain(std::iter::once('…')).collect()
    } else {
        one
    }
}

impl FileAgg {
    fn apply(&mut self, line: &str) {
        if line.contains("<task-id>") {
            scan_task_ends(line, &mut self.ended);
        }
        let Ok(r) = serde_json::from_str::<Rec>(line) else { return };
        let ts = r.timestamp.as_deref().and_then(parse_ts);
        if let Some(t) = ts {
            self.first_ts.get_or_insert(t);
            self.last_ts = Some(self.last_ts.map_or(t, |l| l.max(t)));
        }
        if r.cwd.is_some() {
            self.cwd = r.cwd;
        }
        if let Some(b) = r.git_branch.filter(|b| !b.is_empty()) {
            self.git_branch = Some(b);
        }
        if r.version.is_some() {
            self.version = r.version;
        }
        match r.kind.as_deref() {
            Some("ai-title") => self.title_ai = r.ai_title.or(self.title_ai.take()),
            Some("custom-title") => self.title_custom = r.custom_title.or(self.title_custom.take()),
            Some("summary") => self.summary = r.summary.or(self.summary.take()),
            Some("user") if r.tool_use_result.is_some() => {
                if let Some(Content::Blocks(blocks)) = r.message.as_ref().and_then(|m| m.content.as_ref()) {
                    for b in blocks {
                        if let Some(id) = &b.tool_use_id {
                            self.pending.retain(|p| &p.id != id);
                            if self.agent_calls.contains(id) {
                                self.resolved.insert(id.clone());
                            }
                        }
                    }
                }
                self.thinking = false;
            }
            Some("user") if r.is_meta != Some(true) => {
                self.pending.clear(); // a new prompt: anything still open was interrupted
                self.thinking = false;
                if let Some(p) = r.message.as_ref().and_then(|m| m.content.as_ref()).and_then(first_text).as_deref().and_then(clean_prompt) {
                    self.prompts += 1;
                    if self.first_prompt.is_none() {
                        self.first_prompt = Some(p.clone());
                    }
                    self.last_prompt = Some(p);
                }
            }
            Some("assistant") => {
                let Some(m) = r.message else { return };
                if let Some(Content::Blocks(blocks)) = &m.content {
                    for b in blocks {
                        match b.kind.as_deref() {
                            Some("thinking") | Some("redacted_thinking") => self.thinking = true,
                            Some("text") => self.thinking = false,
                            _ => {}
                        }
                        if b.kind.as_deref() == Some("tool_use") {
                            self.thinking = false;
                            if let (Some(id), Some(name)) = (&b.id, &b.name) {
                                if !self.pending.iter().any(|p| &p.id == id) {
                                    self.pending.push(pending_of(id, name, b.input.as_ref(), ts));
                                    if self.pending.len() > 32 {
                                        self.pending.remove(0);
                                    }
                                }
                            }
                            if let Some(name) = &b.name {
                                self.last_tool = Some(name.clone());
                                self.last_detail = b.input.as_ref().map(short_arg).filter(|d| !d.is_empty());
                                if name == "Agent" || name == "Task" {
                                    if let Some(id) = &b.id {
                                        self.agent_calls.insert(id.clone());
                                    }
                                }
                            }
                        }
                    }
                }
                let model = m.model.filter(|m| !m.starts_with('<'));
                if let Some(mm) = &model {
                    self.model = Some(mm.clone());
                }
                // one API message is split over several lines (one per content block), same usage
                let fresh = m.id.as_ref().is_none_or(|id| self.seen_ids.insert(id.clone()));
                if let (true, Some(u)) = (fresh, m.usage) {
                    self.turns += 1;
                    self.tokens.add(&u);
                    self.context = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
                    if let Some(t) = ts {
                        if t > now_ms() - KEEP_MS {
                            self.recent.push(Turn { ts: t, model: model.unwrap_or_else(|| "unknown".into()), usage: u });
                        }
                    }
                }
            }
            _ => {}
        }
    }

    /// Parse from `offset` to the last complete line.
    fn update(&mut self, path: &Path, meta: &fs::Metadata) {
        let size = meta.len();
        if size < self.offset {
            *self = FileAgg::default();
        }
        self.size = size;
        self.mtime = mtime_ms(meta);
        if size == self.offset {
            return;
        }
        let Ok(mut f) = File::open(path) else { return };
        if f.seek(SeekFrom::Start(self.offset)).is_err() {
            return;
        }
        let mut reader = BufReader::with_capacity(1 << 20, f);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if buf.last() != Some(&b'\n') {
                        break; // a line still being written: read it next time
                    }
                    self.offset += n as u64;
                    if let Ok(s) = std::str::from_utf8(&buf) {
                        self.apply(s);
                    }
                }
            }
        }
        let cut = now_ms() - KEEP_MS;
        self.recent.retain(|t| t.ts > cut);
    }
}

// ── cache ───────────────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
pub struct Store {
    files: Mutex<HashMap<PathBuf, FileAgg>>,
}

impl Store {
    /// Bring every given file up to date (in parallel), returning clones of their aggregates.
    fn refresh(&self, paths: &[PathBuf]) -> HashMap<PathBuf, FileAgg> {
        let stale: Vec<(PathBuf, fs::Metadata, FileAgg)> = {
            let files = self.files.lock().unwrap();
            paths
                .iter()
                .filter_map(|p| {
                    let meta = fs::metadata(p).ok()?;
                    let cur = files.get(p);
                    let changed = cur.is_none_or(|c| c.size != meta.len() || c.mtime != mtime_ms(&meta));
                    changed.then(|| (p.clone(), meta, cur.cloned().unwrap_or_default()))
                })
                .collect()
        };
        let updated: Vec<(PathBuf, FileAgg)> = stale
            .into_par_iter()
            .map(|(p, meta, mut agg)| {
                agg.update(&p, &meta);
                (p, agg)
            })
            .collect();
        let mut files = self.files.lock().unwrap();
        for (p, a) in updated {
            files.insert(p, a);
        }
        paths.iter().filter_map(|p| files.get(p).map(|a| (p.clone(), a.clone()))).collect()
    }
}

// ── discovery ───────────────────────────────────────────────────────────────────────────────────

fn session_files() -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(projects) = fs::read_dir(claude_dir().join("projects")) else { return out };
    for p in projects.flatten() {
        let Ok(it) = fs::read_dir(p.path()) else { continue };
        for f in it.flatten() {
            let path = f.path();
            if path.extension().is_some_and(|e| e == "jsonl") {
                out.push(path);
            }
        }
    }
    out
}

/// `<project>/<session>/subagents/agent-*.jsonl`
fn subagent_files(session_file: &Path) -> Vec<PathBuf> {
    let dir = session_file.with_extension("").join("subagents");
    let Ok(it) = fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<PathBuf> =
        it.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "jsonl")).collect();
    v.sort();
    v
}

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct SubMeta {
    agent_type: Option<String>,
    description: Option<String>,
    tool_use_id: Option<String>,
    spawn_depth: Option<u32>,
    model: Option<String>,
    finished: Option<bool>,
    request_shape: Option<String>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LiveFile {
    pid: i32,
    session_id: String,
    cwd: Option<String>,
    started_at: Option<i64>,
    version: Option<String>,
    kind: Option<String>,
    name: Option<String>,
    status: Option<String>,
    status_updated_at: Option<i64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Live {
    pub pid: i32,
    pub status: String,
    pub tty: Option<String>,
    pub name: Option<String>,
    pub kind: Option<String>,
    pub started_at: Option<i64>,
    pub status_since: Option<i64>,
    pub version: Option<String>,
}

pub fn pid_alive(pid: i32) -> bool {
    // SAFETY: signal 0 only checks that the process exists and is ours.
    pid > 0 && unsafe { libc::kill(pid, 0) } == 0
}

fn ttys(pids: &[i32]) -> HashMap<i32, String> {
    if pids.is_empty() {
        return HashMap::new();
    }
    let list = pids.iter().map(|p| p.to_string()).collect::<Vec<_>>().join(",");
    let Ok(out) = std::process::Command::new("ps").args(["-o", "pid=,tty=", "-p", &list]).output() else {
        return HashMap::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let mut it = l.split_whitespace();
            let pid = it.next()?.parse().ok()?;
            let tty = it.next().filter(|t| *t != "??")?;
            Some((pid, format!("/dev/{tty}")))
        })
        .collect()
}

/// session id → live process (newest wins when a session was resumed twice).
fn live_sessions() -> HashMap<String, Live> {
    let mut found: Vec<LiveFile> = Vec::new();
    if let Ok(it) = fs::read_dir(claude_dir().join("sessions")) {
        for e in it.flatten() {
            let p = e.path();
            if p.extension().is_none_or(|x| x != "json") {
                continue;
            }
            if let Some(lf) = fs::read_to_string(&p).ok().and_then(|s| serde_json::from_str::<LiveFile>(&s).ok()) {
                if pid_alive(lf.pid) {
                    found.push(lf);
                }
            }
        }
    }
    let tty = ttys(&found.iter().map(|l| l.pid).collect::<Vec<_>>());
    let mut out: HashMap<String, Live> = HashMap::new();
    found.sort_by_key(|l| l.started_at.unwrap_or(0));
    for l in found {
        out.insert(
            l.session_id.clone(),
            Live {
                pid: l.pid,
                status: l.status.unwrap_or_else(|| "unknown".into()),
                tty: tty.get(&l.pid).cloned(),
                name: l.name,
                kind: l.kind,
                started_at: l.started_at,
                status_since: l.status_updated_at,
                version: l.version,
            },
        );
        let _ = l.cwd;
    }
    out
}

// ── statusline cache ────────────────────────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Debug, Default)]
pub struct Limit {
    pub used_pct: f64,
    /// unix seconds
    pub resets_at: Option<i64>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct StatusInfo {
    pub context_pct: Option<f64>,
    pub context_size: Option<u64>,
    pub cost_usd: Option<f64>,
    pub model: Option<String>,
    pub updated_ms: i64,
}

fn status_dir() -> PathBuf {
    claude_dir().join("magi").join("status")
}

fn read_status_files() -> Vec<(String, i64, serde_json::Value)> {
    let Ok(it) = fs::read_dir(status_dir()) else { return Vec::new() };
    it.flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().is_none_or(|x| x != "json") {
                return None;
            }
            let meta = e.metadata().ok()?;
            let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(&p).ok()?).ok()?;
            let sid = p.file_stem()?.to_string_lossy().into_owned();
            Some((sid, mtime_ms(&meta), v))
        })
        .collect()
}

fn status_info(v: &serde_json::Value, updated_ms: i64) -> StatusInfo {
    StatusInfo {
        context_pct: v.pointer("/context_window/used_percentage").and_then(|x| x.as_f64()),
        context_size: v.pointer("/context_window/context_window_size").and_then(|x| x.as_u64()),
        cost_usd: v.pointer("/cost/total_cost_usd").and_then(|x| x.as_f64()),
        model: v
            .pointer("/model/display_name")
            .or_else(|| v.pointer("/model/id"))
            .and_then(|x| x.as_str())
            .map(String::from),
        updated_ms,
    }
}

fn limit(v: &serde_json::Value, key: &str) -> Option<Limit> {
    let l = v.pointer(&format!("/rate_limits/{key}"))?;
    let used_pct = l.get("used_percentage")?.as_f64()?;
    let resets_at = l.get("resets_at").and_then(|r| {
        r.as_i64().or_else(|| r.as_f64().map(|f| f as i64)).or_else(|| {
            let s = r.as_str()?;
            s.parse::<i64>().ok().or_else(|| parse_ts(s).map(|ms| ms / 1000))
        })
    });
    Some(Limit { used_pct, resets_at })
}

// ── API types ───────────────────────────────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Debug)]
pub struct Session {
    pub id: String,
    pub project: String,
    pub cwd: Option<String>,
    pub title: String,
    pub last_prompt: Option<String>,
    pub git_branch: Option<String>,
    pub model: Option<String>,
    pub version: Option<String>,
    pub started_at: Option<i64>,
    pub last_activity: i64,
    pub prompts: u32,
    pub turns: u32,
    pub tokens: Tokens,
    pub context: u64,
    pub subagents: u32,
    pub subagents_running: u32,
    pub pending: Option<Pending>,
    pub thinking: bool,
    pub live: Option<Live>,
    pub status: Option<StatusInfo>,
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Agent {
    pub id: String,
    pub main: bool,
    pub parent: Option<String>,
    pub depth: u32,
    pub agent_type: String,
    pub description: Option<String>,
    pub model: Option<String>,
    /// active | idle | waiting | complete | stale
    pub state: String,
    pub background: bool,
    pub started_at: Option<i64>,
    pub last_activity: i64,
    pub turns: u32,
    pub tokens: Tokens,
    pub context: u64,
    pub last_tool: Option<String>,
    pub last_detail: Option<String>,
    pub last_prompt: Option<String>,
    pub path: String,
    pub pending: Option<Pending>,
    pub thinking: bool,
    /// ms since the transcript last grew (a long tool call is quiet until it returns)
    pub quiet_ms: i64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ModelUse {
    pub model: String,
    pub tokens: Tokens,
    pub turns: u32,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Window {
    pub tokens: Tokens,
    pub turns: u32,
    pub models: Vec<ModelUse>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct UsageReport {
    pub five_hour: Option<Limit>,
    pub seven_day: Option<Limit>,
    pub spend: Option<Limit>,
    pub limits_updated_ms: Option<i64>,
    pub statusline_hooked: bool,
    pub window_5h: Window,
    pub window_7d: Window,
    pub today: Window,
    /// tokens per hour for the last 24 h (oldest first)
    pub hourly: Vec<u64>,
}

// ── queries ─────────────────────────────────────────────────────────────────────────────────────


impl Store {
    pub fn sessions(&self) -> Vec<Session> {
        let files = session_files();
        let aggs = self.refresh(&files);
        let live = live_sessions();
        let status: HashMap<String, StatusInfo> =
            read_status_files().into_iter().map(|(sid, t, v)| (sid, status_info(&v, t))).collect();
        let now = now_ms();
        let mut out: Vec<Session> = aggs
            .into_iter()
            .filter_map(|(path, a)| {
                let id = path.file_stem()?.to_string_lossy().into_owned();
                let live = live.get(&id).cloned();
                if a.turns == 0 && a.prompts == 0 && live.is_none() {
                    return None; // empty / aborted sessions
                }
                let subs = subagent_files(&path);
                let running = if live.is_none() {
                    0
                } else {
                    subs.iter()
                        .filter(|p| {
                            let sid = p.file_stem().map(|s| s.to_string_lossy().trim_start_matches("agent-").to_string()).unwrap_or_default();
                            sub_end(&read_meta(p), &sid, &[&a]).is_none()
                                && fs::metadata(p).map(|m| now - mtime_ms(&m) < QUIET_MAX_MS).unwrap_or(false)
                        })
                        .count() as u32
                };
                let project = path.parent()?.file_name()?.to_string_lossy().into_owned();
                let title = a
                    .title_custom
                    .clone()
                    .or_else(|| live.as_ref().and_then(|l| l.name.clone()))
                    .or(a.title_ai.clone())
                    .or(a.summary.clone())
                    .or(a.first_prompt.as_deref().map(|p| one_line(p, 140)))
                    .unwrap_or_else(|| crate::i18n::t("(başlıksız oturum)", "(untitled session)").into());
                Some(Session {
                    status: status.get(&id).cloned(),
                    id,
                    project,
                    cwd: a.cwd.clone(),
                    title,
                    last_prompt: a.last_prompt.clone(),
                    git_branch: a.git_branch.clone(),
                    model: a.model.clone(),
                    version: a.version.clone(),
                    started_at: a.first_ts,
                    last_activity: a.last_ts.unwrap_or(a.mtime).max(a.mtime.min(now)),
                    prompts: a.prompts,
                    turns: a.turns,
                    tokens: a.tokens,
                    context: a.context,
                    subagents: subs.len() as u32,
                    subagents_running: running,
                    pending: a.pending.last().cloned(),
                    thinking: a.thinking,
                    live,
                    path: path.to_string_lossy().into_owned(),
                    size: a.size,
                })
            })
            .collect();
        out.sort_by(|a, b| b.live.is_some().cmp(&a.live.is_some()).then(b.last_activity.cmp(&a.last_activity)));
        out
    }

    pub fn agents(&self, session_path: &str) -> Vec<Agent> {
        let main_path = PathBuf::from(session_path);
        let subs = subagent_files(&main_path);
        let mut all = vec![main_path.clone()];
        all.extend(subs.iter().cloned());
        let aggs = self.refresh(&all);
        let now = now_ms();
        let id = main_path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let live = live_sessions().remove(&id);
        let Some(main) = aggs.get(&main_path) else { return Vec::new() };

        let main_state = match &live {
            Some(l) => live_state(&l.status),
            None => "offline".to_string(),
        };
        let mut out = vec![Agent {
            id: "main".into(),
            main: true,
            parent: None,
            depth: 0,
            agent_type: "main".into(),
            description: live.as_ref().and_then(|l| l.name.clone()).or(main.title_custom.clone()).or(main.title_ai.clone()),
            model: main.model.clone(),
            state: main_state,
            background: false,
            started_at: main.first_ts,
            last_activity: main.last_ts.unwrap_or(main.mtime),
            turns: main.turns,
            tokens: main.tokens,
            context: main.context,
            last_tool: main.last_tool.clone(),
            last_detail: main.last_detail.clone(),
            last_prompt: main.last_prompt.clone(),
            path: session_path.to_string(),
            pending: main.pending.last().cloned(),
            thinking: main.thinking,
            quiet_ms: 0,
        }];

        // which transcript made each Agent call: the parent of the subagent it started
        let mut call_owner: HashMap<String, String> = HashMap::new();
        for c in &main.agent_calls {
            call_owner.insert(c.clone(), "main".into());
        }
        let sub_ids: Vec<(PathBuf, String)> = subs
            .iter()
            .map(|p| {
                let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                (p.clone(), stem.trim_start_matches("agent-").to_string())
            })
            .collect();
        for (p, sid) in &sub_ids {
            if let Some(a) = aggs.get(p) {
                for c in &a.agent_calls {
                    call_owner.insert(c.clone(), sid.clone());
                }
            }
        }
        for (p, sid) in sub_ids {
            let Some(a) = aggs.get(&p) else { continue };
            let meta = read_meta(&p);
            let all: Vec<&FileAgg> = std::iter::once(main).chain(aggs.values()).collect();
            let quiet = now - a.mtime;
            let state = match sub_end(&meta, &sid, &all).as_deref() {
                Some("completed") => "complete",
                Some("failed") => "failed",
                Some(_) => "stopped",
                None if live.is_some() && quiet < QUIET_MAX_MS => "active",
                None => "stale",
            };
            out.push(Agent {
                id: sid.clone(),
                main: false,
                parent: meta.tool_use_id.as_ref().and_then(|t| call_owner.get(t).cloned()).or(Some("main".into())),
                depth: meta.spawn_depth.unwrap_or(1),
                agent_type: meta.agent_type.clone().unwrap_or_else(|| "subagent".into()),
                description: meta.description.clone(),
                model: a.model.clone().or(meta.model.clone()),
                state: state.into(),
                background: meta.request_shape.as_deref() == Some("background"),
                started_at: a.first_ts,
                last_activity: a.last_ts.unwrap_or(a.mtime),
                turns: a.turns,
                tokens: a.tokens,
                context: a.context,
                last_tool: a.last_tool.clone(),
                last_detail: a.last_detail.clone(),
                last_prompt: a.first_prompt.clone(),
                path: p.to_string_lossy().into_owned(),
                pending: if state == "active" { a.pending.last().cloned() } else { None },
                quiet_ms: if state == "active" { quiet } else { 0 },
                thinking: a.thinking && state == "active",
            });
        }
        out
    }

    pub fn usage(&self) -> UsageReport {
        let mut files = session_files();
        let sub: Vec<PathBuf> = files.iter().flat_map(|p| subagent_files(p)).collect();
        files.extend(sub);
        let aggs = self.refresh(&files);
        let now = now_ms();
        let h5 = now - 5 * 3600 * 1000;
        let d7 = now - 7 * 24 * 3600 * 1000;
        let day_start = {
            use chrono::{Local, TimeZone};
            let today = Local::now().date_naive().and_hms_opt(0, 0, 0).unwrap();
            Local.from_local_datetime(&today).single().map(|d| d.timestamp_millis()).unwrap_or(now)
        };
        let mut w5: HashMap<String, ModelUse> = HashMap::new();
        let mut w7: HashMap<String, ModelUse> = HashMap::new();
        let mut wd: HashMap<String, ModelUse> = HashMap::new();
        let mut hourly = vec![0u64; 24];
        for a in aggs.values() {
            for t in &a.recent {
                let put = |m: &mut HashMap<String, ModelUse>| {
                    let e = m.entry(t.model.clone()).or_insert_with(|| ModelUse { model: t.model.clone(), ..Default::default() });
                    e.tokens.add(&t.usage);
                    e.turns += 1;
                };
                if t.ts >= d7 {
                    put(&mut w7);
                }
                if t.ts >= h5 {
                    put(&mut w5);
                }
                if t.ts >= day_start {
                    put(&mut wd);
                }
                let age_h = (now - t.ts) / 3_600_000;
                if (0..24).contains(&age_h) {
                    hourly[23 - age_h as usize] += t.usage.input_tokens + t.usage.output_tokens + t.usage.cache_creation_input_tokens;
                }
            }
        }
        let window = |m: HashMap<String, ModelUse>| {
            let mut models: Vec<ModelUse> =
                m.into_values().filter(|mu| mu.tokens.input + mu.tokens.output + mu.tokens.cache_read > 0).collect();
            models.sort_by(|a, b| (b.tokens.output + b.tokens.input).cmp(&(a.tokens.output + a.tokens.input)));
            let mut w = Window::default();
            for mu in &models {
                w.tokens.add_tokens(&mu.tokens);
                w.turns += mu.turns;
            }
            w.models = models;
            w
        };

        let mut status = read_status_files();
        status.retain(|(_, _, v)| v.get("rate_limits").is_some());
        status.sort_by_key(|(_, t, _)| *t);
        let latest = status.last();
        UsageReport {
            five_hour: latest.and_then(|(_, _, v)| limit(v, "five_hour")),
            seven_day: latest.and_then(|(_, _, v)| limit(v, "seven_day")),
            spend: latest.and_then(|(_, _, v)| limit(v, "spend_limit")),
            limits_updated_ms: latest.map(|(_, t, _)| *t),
            statusline_hooked: status_dir().is_dir(),
            window_5h: window(w5),
            window_7d: window(w7),
            today: window(wd),
            hourly,
        }
    }
}

fn read_meta(jsonl: &Path) -> SubMeta {
    let p = jsonl.with_extension("meta.json");
    fs::read_to_string(p).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// sessions/<pid>.json `status` → board state.
fn live_state(status: &str) -> String {
    let s = status.to_lowercase();
    if s.contains("wait") || s.contains("permission") || s.contains("input") || s.contains("block") || s.contains("ask") {
        "waiting".into()
    } else if s == "busy" || s == "shell" || s.contains("run") || s.contains("work") || s.contains("stream") {
        "active".into()
    } else {
        "idle".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "reads the real ~/.claude"]
    fn scan_real_home() {
        let store = Store::default();
        let t = std::time::Instant::now();
        let s = store.sessions();
        println!("sessions: {} in {:?}", s.len(), t.elapsed());
        let t = std::time::Instant::now();
        let _ = store.sessions();
        println!("rescan in {:?}", t.elapsed());
        for x in s.iter().take(4) {
            println!("{} | {} | live={:?} | pending={:?} thinking={}", x.id, x.title, x.live.as_ref().map(|l| &l.status), x.pending.as_ref().map(|p| (&p.tool, &p.detail)), x.thinking);
        }
        let big = s.iter().max_by_key(|x| x.subagents).unwrap();
        for a in store.agents(&big.path) {
            println!("  agent {} parent={:?} depth={} type={} state={} model={:?}", a.id, a.parent, a.depth, a.agent_type, a.state, a.model);
        }
        let t = std::time::Instant::now();
        let u = store.usage();
        println!("usage in {:?}: 5h={:?} 7d={:?} w5 turns={} w7 tokens={:?}", t.elapsed(), u.five_hour, u.seven_day, u.window_5h.turns, u.window_7d.tokens);
        for m in &u.window_7d.models { println!("  {} {:?}", m.model, m.tokens); }
    }
}



#[cfg(test)]
mod state_check {
    use super::*;
    #[test]
    #[ignore = "reads the real ~/.claude"]
    fn states_real() {
        let store = Store::default();
        let mut counts: HashMap<String, u32> = HashMap::new();
        for s in store.sessions().iter().filter(|s| s.subagents > 0) {
            let ag = store.agents(&s.path);
            for a in ag.iter().filter(|a| !a.main) {
                *counts.entry(format!("{}:{}", if s.live.is_some() { "live" } else { "dead" }, a.state)).or_default() += 1;
            }
            if s.id.starts_with("853f24c0") {
                for a in &ag {
                    println!("  {} {} {} quiet={}s", a.agent_type, a.state, a.model.clone().unwrap_or_default(), a.quiet_ms / 1000);
                }
            }
        }
        println!("{counts:?}");
    }
}











