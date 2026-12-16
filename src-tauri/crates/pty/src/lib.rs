//! Terminal sessions on a pseudo-terminal (m1-terminal-backend, THINK decision 1; KB §e).
//!
//! [`Terminals`] spawns a program on a native pseudo-terminal (`portable-pty`: ConPTY on Windows
//! 10 1809+, the system PTY on macOS and Linux), writes to it, resizes and kills it. A reader
//! thread per session hands the output to a callback as [`Output::Data`] text (at most
//! [`chunk::READ_SIZE`] bytes read at a time, never splitting a character) under watermark flow
//! control ([`flow`]), then [`Output::Exit`] once the program has ended and its output is read.
//! Dropping [`Terminals`] kills every session. A killed program gets a hang-up and, on macOS and
//! Linux, [`GRACE`] to end by itself before it is ended by force; the programs it started are left
//! to the system (CR-001). Its last output is read on and dropped, and its exit does not wait for the
//! programs left behind (CR-002). The program is the caller's: the gateway passes only
//! [`shell::system_shell`].

pub mod chunk;
pub mod flow;
pub mod shell;

use chunk::{Utf8Chunker, READ_SIZE};
use flow::FlowGate;
use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use shell::Shell;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

/// The widest and tallest terminal accepted; smaller or larger sizes are clamped.
pub const MAX_COLS: u16 = 1000;
pub const MAX_ROWS: u16 = 500;

/// How long a killed program has to end by itself before it is ended by force (macOS, Linux).
pub const GRACE: Duration = Duration::from_millis(500);

/// How long [`Terminals::kill_all`] waits at most for all the programs together: well above
/// [`GRACE`] and the forced end (about 0.7 s), which take longer on a busy machine (CR-002).
const KILL_ALL_WAIT: Duration = Duration::from_secs(3);

/// How often a program being ended is looked at.
const POLL: Duration = Duration::from_millis(5);

/// A terminal's id: `t1`, `t2`, ... in the order they were started, never reused.
pub type TerminalId = String;

/// What a terminal sends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[cfg_attr(feature = "bindings", ts(rename = "TerminalEvent"))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Output {
    /// Text written by the program.
    Data { data: String },
    /// The program has ended (`code` 0 on success; after a kill, what the system reports).
    Exit { code: u32 },
}

/// What to start, where and at what size.
#[derive(Debug, Clone)]
pub struct SpawnOptions {
    pub shell: Shell,
    pub cwd: PathBuf,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// No terminal with this id is running.
    NotFound,
    /// The system refused: the message says why.
    Pty(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::NotFound => write!(f, "no such terminal"),
            Error::Pty(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for Error {}

fn pty_error(e: impl std::fmt::Display) -> Error {
    Error::Pty(e.to_string())
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(1, MAX_COLS),
        rows: rows.clamp(1, MAX_ROWS),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// One running terminal. The master and the writer are dropped when the program ends, which on
/// Windows closes the pseudo console so the reader sees the end of the output.
struct Session {
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    gate: FlowGate,
    /// Tells the waiter thread that the program is to end.
    end: mpsc::Sender<()>,
    /// Whether the program has been collected. The waiter collects it while holding this lock, so
    /// a signal sent under it never reaches another process that got the same number.
    ended: Mutex<bool>,
    ended_changed: Condvar,
}

impl Session {
    /// Asks the program to end and returns at once; the waiter thread makes sure that it does.
    fn kill(&self) {
        {
            let ended = lock(&self.ended);
            if !*ended {
                let _ = lock(&self.killer).kill();
            }
        }
        let _ = self.end.send(());
        self.gate.close();
    }

    /// Waits for the program's end and returns its code (the waiter thread's work).
    fn collect(&self, child: &mut (dyn Child + Send + Sync), end: &mpsc::Receiver<()>) -> u32 {
        let status = if cfg!(unix) {
            // Told by kill, or by the reader once the output is over.
            let _ = end.recv();
            let start = Instant::now();
            let mut forced = false;
            // Looked at again and again, never waited for: the lock is free in between, so
            // `wait_ended` keeps its limit even if the program never ends (CR-002).
            loop {
                {
                    let mut ended = lock(&self.ended);
                    if let Some(status) = child.try_wait().transpose() {
                        *ended = true;
                        break status;
                    }
                    if !forced && start.elapsed() >= GRACE {
                        // A second hang-up, a short wait, then SIGKILL.
                        forced = true;
                        let _ = child.kill();
                    }
                }
                std::thread::sleep(POLL);
            }
        } else {
            // Windows ends a killed program by force by itself, and the pseudo console closes only
            // after its program: wait for it from the start.
            let status = child.wait();
            *lock(&self.ended) = true;
            status
        };
        self.ended_changed.notify_all();
        status.map(|s| s.exit_code()).unwrap_or(1)
    }

    /// Waits until the program has been collected, at most until `limit`.
    fn wait_ended(&self, limit: Instant) {
        let left = limit.saturating_duration_since(Instant::now());
        let _ = self
            .ended_changed
            .wait_timeout_while(lock(&self.ended), left, |ended| !*ended);
    }
}

type Sessions = Arc<Mutex<HashMap<TerminalId, Arc<Session>>>>;

/// Where a terminal's output goes, shared by its two threads: one exit, nothing after it.
struct Outlet<S: Fn(Output)> {
    /// Gone once the exit has been sent.
    sink: Mutex<Option<S>>,
    sessions: Weak<Mutex<HashMap<TerminalId, Arc<Session>>>>,
    id: TerminalId,
}

impl<S: Fn(Output)> Outlet<S> {
    fn data(&self, data: String) {
        if let Some(sink) = lock(&self.sink).as_ref() {
            sink(Output::Data { data });
        }
    }

    /// Takes the terminal off the list, then sends its exit, the first time it is called.
    fn exit(&self, code: u32) {
        let Some(sink) = lock(&self.sink).take() else {
            return;
        };
        if let Some(sessions) = self.sessions.upgrade() {
            lock(&sessions).remove(&self.id);
        }
        sink(Output::Exit { code });
    }
}

/// The running terminals.
#[derive(Default)]
pub struct Terminals {
    next: AtomicU64,
    sessions: Sessions,
    /// Killed terminals whose program may not have ended yet.
    ending: Mutex<Vec<Weak<Session>>>,
}

impl Terminals {
    /// Starts `options.shell` on a new pseudo-terminal. `make_sink` is given the new id before
    /// the program starts; the sink it returns receives the output, from the session's own
    /// thread, until [`Output::Exit`].
    pub fn spawn<S: Fn(Output) + Send + 'static>(
        &self,
        options: SpawnOptions,
        make_sink: impl FnOnce(&str) -> S,
    ) -> Result<TerminalId, Error> {
        let id = format!("t{}", self.next.fetch_add(1, Ordering::Relaxed) + 1);
        let sink = make_sink(&id);
        let pair = native_pty_system()
            .openpty(size(options.cols, options.rows))
            .map_err(pty_error)?;
        let mut cmd = CommandBuilder::new(&options.shell.program);
        cmd.args(&options.shell.args);
        cmd.cwd(&options.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        let mut child = pair.slave.spawn_command(cmd).map_err(pty_error)?;
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(pty_error)?;
        let writer = pair.master.take_writer().map_err(pty_error)?;
        let (end_tx, end_rx) = mpsc::channel();
        let session = Arc::new(Session {
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(Some(writer)),
            killer: Mutex::new(child.clone_killer()),
            gate: FlowGate::default(),
            end: end_tx,
            ended: Mutex::new(false),
            ended_changed: Condvar::new(),
        });
        lock(&self.sessions).insert(id.clone(), Arc::clone(&session));

        let outlet = Arc::new(Outlet {
            sink: Mutex::new(Some(sink)),
            sessions: Arc::downgrade(&self.sessions),
            id: id.clone(),
        });

        // The waiter: the exit code, then the pseudo-terminal closed so the reader can finish.
        let (code_tx, code_rx) = mpsc::channel();
        {
            let session = Arc::clone(&session);
            let outlet = Arc::clone(&outlet);
            std::thread::Builder::new()
                .name(format!("pty-wait-{id}"))
                .spawn(move || {
                    let code = session.collect(&mut *child, &end_rx);
                    lock(&session.writer).take();
                    lock(&session.master).take();
                    // Here the output is over or the terminal was killed: the exit does not wait
                    // for a reader held by a program left behind (CR-002). On Windows the program
                    // is collected before its output is over: the reader sends the exit.
                    if cfg!(unix) {
                        outlet.exit(code);
                    }
                    let _ = code_tx.send(code);
                })
                .map_err(pty_error)?;
        }
        std::thread::Builder::new()
            .name(format!("pty-read-{id}"))
            .spawn(move || read_loop(reader, &session, &outlet, code_rx))
            .map_err(pty_error)?;
        Ok(id)
    }

    fn get(&self, id: &str) -> Result<Arc<Session>, Error> {
        lock(&self.sessions).get(id).cloned().ok_or(Error::NotFound)
    }

    /// Writes typed input to the terminal.
    pub fn write(&self, id: &str, bytes: &[u8]) -> Result<(), Error> {
        let session = self.get(id)?;
        let mut writer = lock(&session.writer);
        let writer = writer.as_mut().ok_or(Error::NotFound)?;
        writer.write_all(bytes).map_err(pty_error)?;
        writer.flush().map_err(pty_error)
    }

    /// Sets the terminal's size (clamped to 1..=[`MAX_COLS`] and 1..=[`MAX_ROWS`]).
    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), Error> {
        let session = self.get(id)?;
        let master = lock(&session.master);
        let master = master.as_ref().ok_or(Error::NotFound)?;
        master.resize(size(cols, rows)).map_err(pty_error)
    }

    /// Notes `bytes` of output written to the screen by the front end.
    pub fn ack(&self, id: &str, bytes: usize) -> Result<(), Error> {
        self.get(id)?.gate.ack(bytes);
        Ok(())
    }

    /// Ends the terminal's program, without waiting for it; its [`Output::Exit`] still follows.
    pub fn kill(&self, id: &str) -> Result<(), Error> {
        let session = lock(&self.sessions).remove(id).ok_or(Error::NotFound)?;
        {
            let mut ending = lock(&self.ending);
            ending.retain(|s| s.strong_count() > 0);
            ending.push(Arc::downgrade(&session));
        }
        session.kill();
        Ok(())
    }

    /// Ends every terminal; returns how many were running. On macOS and Linux it waits for their
    /// programs, and for those of terminals already killed, so that the app can exit after it.
    pub fn kill_all(&self) -> usize {
        let all: Vec<Arc<Session>> = lock(&self.sessions).drain().map(|(_, s)| s).collect();
        for session in &all {
            session.kill();
        }
        if cfg!(unix) {
            let limit = Instant::now() + KILL_ALL_WAIT;
            let ending: Vec<Weak<Session>> = lock(&self.ending).drain(..).collect();
            for session in ending.iter().filter_map(Weak::upgrade).chain(all.clone()) {
                session.wait_ended(limit);
            }
        }
        all.len()
    }

    /// How many terminals are running.
    pub fn len(&self) -> usize {
        lock(&self.sessions).len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl Drop for Terminals {
    fn drop(&mut self) {
        self.kill_all();
    }
}

fn read_loop<S: Fn(Output)>(
    mut reader: Box<dyn Read + Send>,
    session: &Session,
    outlet: &Outlet<S>,
    code: mpsc::Receiver<u32>,
) {
    let mut chunker = Utf8Chunker::default();
    let mut buf = vec![0u8; READ_SIZE];
    loop {
        let open = session.gate.wait();
        let n = match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        // After a kill the output is read on and dropped: on macOS a program cannot end while its
        // output is unread (CR-002).
        if !open {
            continue;
        }
        let text = chunker.push(&buf[..n]);
        if !text.is_empty() {
            session.gate.sent(text.len());
            outlet.data(text);
        }
    }
    let rest = chunker.finish();
    if !rest.is_empty() {
        outlet.data(rest);
    }
    // The output is over: make sure the program is gone before waiting for its code.
    session.kill();
    outlet.exit(code.recv().unwrap_or(1));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_clamped() {
        let s = size(0, 0);
        assert_eq!((s.cols, s.rows), (1, 1));
        let s = size(u16::MAX, u16::MAX);
        assert_eq!((s.cols, s.rows), (MAX_COLS, MAX_ROWS));
        let s = size(80, 24);
        assert_eq!((s.cols, s.rows), (80, 24));
    }

    #[test]
    fn unknown_ids_are_not_found() {
        let t = Terminals::default();
        assert_eq!(t.write("t9", b"x"), Err(Error::NotFound));
        assert_eq!(t.resize("t9", 80, 24), Err(Error::NotFound));
        assert_eq!(t.ack("t9", 1), Err(Error::NotFound));
        assert_eq!(t.kill("t9"), Err(Error::NotFound));
        assert_eq!(t.kill_all(), 0);
        assert!(t.is_empty());
    }

    /// A program that ends at `end`, or never, whatever it is sent (CR-002).
    #[derive(Debug, Clone)]
    struct Stubborn {
        end: Option<Instant>,
    }

    impl ChildKiller for Stubborn {
        fn kill(&mut self) -> std::io::Result<()> {
            Ok(())
        }
        fn clone_killer(&self) -> Box<dyn ChildKiller + Send + Sync> {
            Box::new(self.clone())
        }
    }

    impl Child for Stubborn {
        fn try_wait(&mut self) -> std::io::Result<Option<portable_pty::ExitStatus>> {
            let ended = self.end.is_some_and(|end| Instant::now() >= end);
            Ok(ended.then(|| portable_pty::ExitStatus::with_exit_code(0)))
        }
        fn wait(&mut self) -> std::io::Result<portable_pty::ExitStatus> {
            loop {
                std::thread::park();
            }
        }
        fn process_id(&self) -> Option<u32> {
            None
        }
        #[cfg(windows)]
        fn as_raw_handle(&self) -> Option<std::os::windows::io::RawHandle> {
            None
        }
    }

    /// One terminal running `program`, which its waiter thread collects.
    fn running(program: Stubborn) -> (Terminals, Arc<Session>) {
        let (end, told) = mpsc::channel();
        let session = Arc::new(Session {
            master: Mutex::new(None),
            writer: Mutex::new(None),
            killer: Mutex::new(program.clone_killer()),
            gate: FlowGate::default(),
            end,
            ended: Mutex::new(false),
            ended_changed: Condvar::new(),
        });
        let terminals = Terminals::default();
        lock(&terminals.sessions).insert("t1".into(), Arc::clone(&session));
        let waited = Arc::clone(&session);
        let mut program = program;
        std::thread::spawn(move || waited.collect(&mut program, &told));
        (terminals, session)
    }

    #[test]
    fn kill_all_returns_when_a_program_never_ends() {
        let (terminals, _) = running(Stubborn { end: None });
        let (done, returned) = mpsc::channel();
        // It outlives a failing test; the process ends it.
        std::thread::spawn(move || done.send(terminals.kill_all()));
        assert_eq!(
            returned.recv_timeout(2 * KILL_ALL_WAIT),
            Ok(1),
            "kill_all has a limit"
        );
    }

    /// A forced end takes about 0.7 s, more on a busy machine (THINK r5).
    #[cfg(unix)]
    #[test]
    fn kill_all_waits_for_a_program_slow_to_end() {
        let start = Instant::now();
        let (terminals, session) = running(Stubborn {
            end: Some(start + Duration::from_millis(1500)),
        });
        assert_eq!(terminals.kill_all(), 1);
        assert!(*lock(&session.ended), "the program has ended");
        assert!(start.elapsed() < KILL_ALL_WAIT, "and no longer than that");
    }

    #[test]
    fn output_serializes_with_a_kind() {
        let data = serde_json::to_string(&Output::Data { data: "hi".into() }).unwrap();
        assert_eq!(data, r#"{"kind":"data","data":"hi"}"#);
        let exit = serde_json::to_string(&Output::Exit { code: 3 }).unwrap();
        assert_eq!(exit, r#"{"kind":"exit","code":3}"#);
    }
}
