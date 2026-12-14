//! Integration tests of `semola-pty` on the real pseudo-terminal of the system they run on
//! (m1-terminal-backend, THINK decision 5): CI runs them on Linux, macOS and Windows.

use semola_pty::flow::HIGH;
use semola_pty::shell::{system_shell, Shell};
use semola_pty::{chunk::READ_SIZE, Output, SpawnOptions, Terminals};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(60);

fn options(shell: Shell) -> SpawnOptions {
    SpawnOptions {
        shell,
        cwd: std::env::temp_dir(),
        cols: 100,
        rows: 30,
    }
}

/// Everything a terminal has sent, read as it arrives.
struct Screen {
    rx: Receiver<Output>,
    text: String,
    exit: Option<u32>,
}

impl Screen {
    fn new(rx: Receiver<Output>) -> Self {
        Screen {
            rx,
            text: String::new(),
            exit: None,
        }
    }

    /// Takes what has arrived within `timeout`; false when nothing did.
    fn pump(&mut self, timeout: Duration) -> bool {
        match self.rx.recv_timeout(timeout) {
            Ok(Output::Data { data }) => {
                self.text.push_str(&data);
                true
            }
            Ok(Output::Exit { code }) => {
                self.exit = Some(code);
                true
            }
            Err(_) => false,
        }
    }

    /// Reads until `done` holds, answering the cursor-position query ConPTY may send.
    fn until(&mut self, t: &Terminals, id: &str, what: &str, done: impl Fn(&Screen) -> bool) {
        let start = Instant::now();
        let mut answered = 0;
        while !done(self) {
            assert!(
                start.elapsed() < WAIT,
                "timed out waiting for {what}; got {:?}",
                self.text
            );
            self.pump(Duration::from_millis(200));
            let asked = self.text.matches("\x1b[6n").count();
            while answered < asked {
                let _ = t.write(id, b"\x1b[1;1R");
                answered += 1;
            }
        }
    }
}

fn spawn(t: &Terminals, shell: Shell) -> (String, Screen) {
    let (tx, rx) = channel();
    let id = t
        .spawn(options(shell), |_| {
            move |o| {
                let _ = tx.send(o);
            }
        })
        .expect("spawn");
    (id, Screen::new(rx))
}

#[test]
fn pty_default_shell_runs_echo() {
    let t = Terminals::default();
    let (id, mut screen) = spawn(&t, system_shell());
    assert_eq!(id, "t1");
    // The quotes keep the typed line (echoed back by the terminal) from matching by itself.
    t.write(&id, b"echo semola\"-pty-\"ok\r").unwrap();
    screen.until(&t, &id, "the echo", |s| s.text.contains("semola-pty-ok"));
    t.resize(&id, 120, 40).expect("resize a live terminal");
    t.write(&id, b"exit\r").unwrap();
    screen.until(&t, &id, "the exit", |s| s.exit.is_some());
    assert_eq!(screen.exit, Some(0));
    assert!(t.is_empty(), "an ended terminal leaves the list");
}

#[cfg(unix)]
#[test]
fn pty_resize_reaches_the_program() {
    let t = Terminals::default();
    let (id, mut screen) = spawn(&t, system_shell());
    t.resize(&id, 101, 37).unwrap();
    t.write(&id, b"stty size\r").unwrap();
    screen.until(&t, &id, "the size", |s| s.text.contains("37 101"));
}

#[test]
fn pty_kill_ends_the_program_with_an_exit() {
    let t = Terminals::default();
    let (id, mut screen) = spawn(&t, system_shell());
    screen.until(&t, &id, "some output", |s| !s.text.is_empty());
    t.kill(&id).unwrap();
    screen.until(&t, &id, "the exit", |s| s.exit.is_some());
    assert!(
        t.write(&id, b"x").is_err(),
        "a killed terminal takes no input"
    );
}

#[test]
fn pty_kill_all_ends_every_terminal() {
    let t = Terminals::default();
    let (a, mut sa) = spawn(&t, system_shell());
    let (b, mut sb) = spawn(&t, system_shell());
    assert_eq!(t.len(), 2);
    assert_eq!(t.kill_all(), 2);
    sa.until(&t, &a, "a's exit", |s| s.exit.is_some());
    sb.until(&t, &b, "b's exit", |s| s.exit.is_some());
    assert!(t.is_empty());
}

/// A program that writes far more than HIGH bytes.
fn flood() -> Shell {
    if cfg!(windows) {
        Shell {
            program: "cmd.exe".into(),
            args: vec![
                "/c".into(),
                "for /l %i in (1,1,60000) do @echo semola-flow-control-line".into(),
            ],
        }
    } else {
        Shell {
            program: "/bin/sh".into(),
            args: vec![
                "-c".into(),
                "i=0; while [ $i -lt 60000 ]; do echo semola-flow-control-line; i=$((i+1)); done"
                    .into(),
            ],
        }
    }
}

#[test]
fn pty_flow_control_pauses_without_acks_and_resumes_with_them() {
    let t = Terminals::default();
    let (id, mut screen) = spawn(&t, flood());
    // Without acknowledgements the output stops a little above HIGH.
    screen.until(&t, &id, "HIGH bytes", |s| s.text.len() > HIGH);
    while screen.pump(Duration::from_millis(1500)) {}
    let paused_at = screen.text.len();
    assert!(screen.exit.is_none(), "paused before the end");
    assert!(
        paused_at <= HIGH + 2 * READ_SIZE,
        "paused at {paused_at} bytes"
    );
    // Acknowledging everything lets it run to the end.
    let mut acked = 0;
    let start = Instant::now();
    while screen.exit.is_none() {
        assert!(start.elapsed() < WAIT * 2, "never ended after acks");
        let len = screen.text.len();
        if len > acked {
            // After the end the terminal is gone; a late ack is refused, which is fine.
            let _ = t.ack(&id, len - acked);
            acked = len;
        }
        screen.pump(Duration::from_millis(200));
    }
    // ConPTY keeps its own screen and, after a pause, may send that screen instead of every line
    // written meanwhile (THINK 7): the counts hold where the PTY passes every byte.
    if cfg!(unix) {
        assert!(screen.text.len() > paused_at + HIGH, "resumed after acks");
        assert_eq!(
            screen.text.matches("semola-flow-control-line").count(),
            60000
        );
    }
}
