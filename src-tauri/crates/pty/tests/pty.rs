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

/// Kills `id` and tells whether its exit came within 5 s. When it did not, the terminals are given up
/// instead of dropped, so a program that never ends fails the test and does not hang it (CR-002).
fn exits_after_kill(t: Terminals, id: &str, screen: &mut Screen) -> bool {
    t.kill(id).unwrap();
    let start = Instant::now();
    while screen.exit.is_none() && start.elapsed() < Duration::from_secs(5) {
        screen.pump(Duration::from_millis(20));
    }
    if screen.exit.is_none() {
        std::mem::forget(t);
    }
    screen.exit.is_some()
}

#[test]
fn pty_kill_ends_a_program_with_unread_output() {
    let t = Terminals::default();
    let (id, mut screen) = spawn(&t, flood());
    // Not acknowledged: the reader pauses and the program waits with its output in the terminal.
    screen.until(&t, &id, "HIGH bytes", |s| s.text.len() > HIGH);
    while screen.pump(Duration::from_millis(500)) {}
    assert!(screen.exit.is_none(), "paused before the end");
    assert!(
        exits_after_kill(t, &id, &mut screen),
        "the exit follows the kill"
    );
}

/// The end of a shell (m1-terminal-backend CR-001): a hang-up first, then by force, the shell only.
#[cfg(unix)]
mod end {
    use super::*;
    use std::process::Command;

    /// A shell that ignores the hang-up; it prints its process number.
    const STUBBORN: &str = "trap '' HUP; echo \"pid=$$=\"; while :; do sleep 1; done";

    fn script(t: &Terminals, text: &str) -> (String, Screen) {
        spawn(
            t,
            Shell {
                program: "/bin/sh".into(),
                args: vec!["-c".into(), text.into()],
            },
        )
    }

    /// The number the script prints as `<name>=<number>=`, once it is on the screen.
    fn number(t: &Terminals, id: &str, screen: &mut Screen, name: &str) -> String {
        let find = |text: &str| {
            let (_, rest) = text.split_once(&format!("{name}="))?;
            let (number, _) = rest.split_once('=')?;
            Some(number.to_string())
        };
        screen.until(t, id, name, |s| find(&s.text).is_some());
        find(&screen.text).unwrap()
    }

    fn signal(pid: &str, signal: &str) -> bool {
        Command::new("/bin/sh")
            .args(["-c", &format!("kill -{signal} {pid} 2>/dev/null")])
            .status()
            .unwrap()
            .success()
    }

    fn alive(pid: &str) -> bool {
        signal(pid, "0")
    }

    /// Reads until `done` holds or `limit` has passed.
    fn within(screen: &mut Screen, limit: Duration, done: impl Fn(&Screen) -> bool) -> bool {
        let start = Instant::now();
        while !done(screen) && start.elapsed() < limit {
            screen.pump(Duration::from_millis(20));
        }
        done(screen)
    }

    #[test]
    fn pty_kill_ends_a_shell_that_ignores_the_hang_up() {
        let t = Terminals::default();
        let (id, mut screen) = script(&t, STUBBORN);
        let pid = number(&t, &id, &mut screen, "pid");
        let start = Instant::now();
        t.kill(&id).unwrap();
        assert!(
            start.elapsed() < Duration::from_millis(200),
            "kill returns at once"
        );
        let ended = within(&mut screen, Duration::from_secs(5), |s| s.exit.is_some());
        let left = alive(&pid);
        signal(&pid, "9");
        assert!(ended, "the exit follows");
        assert!(!left, "the shell is gone");
    }

    /// The rare hang of CI on macOS (CR-002): more output on its way when the shell is killed.
    #[test]
    fn pty_kill_ends_shells_killed_at_their_first_output() {
        for n in 1..=20 {
            let t = Terminals::default();
            let (id, mut screen) = spawn(&t, system_shell());
            screen.until(&t, &id, "some output", |s| !s.text.is_empty());
            assert!(
                exits_after_kill(t, &id, &mut screen),
                "the exit of shell {n} follows the kill"
            );
        }
    }

    #[test]
    fn pty_kill_all_waits_for_shells_that_ignore_the_hang_up() {
        let t = Terminals::default();
        let mut shells: Vec<_> = (0..3).map(|_| script(&t, STUBBORN)).collect();
        let pids: Vec<_> = shells
            .iter_mut()
            .map(|(id, screen)| number(&t, id, screen, "pid"))
            .collect();
        let start = Instant::now();
        assert_eq!(t.kill_all(), 3);
        let took = start.elapsed();
        let left: Vec<_> = pids.iter().filter(|pid| alive(pid)).collect();
        left.iter().for_each(|pid| {
            signal(pid, "9");
        });
        assert!(left.is_empty(), "still alive: {left:?}");
        assert!(took < Duration::from_secs(2), "one limit for all: {took:?}");
    }

    #[test]
    fn pty_kill_all_waits_for_a_terminal_already_being_ended() {
        let t = Terminals::default();
        let (id, mut screen) = script(&t, STUBBORN);
        let pid = number(&t, &id, &mut screen, "pid");
        t.kill(&id).unwrap();
        assert_eq!(t.kill_all(), 0, "it is no longer a running terminal");
        let left = alive(&pid);
        signal(&pid, "9");
        assert!(!left, "the shell is gone");
    }

    #[test]
    fn pty_kill_leaves_a_shell_the_time_to_end_by_itself() {
        let t = Terminals::default();
        let (id, mut screen) = script(
            &t,
            "trap 'sleep 0.1; exit 7' HUP; echo ready; while :; do sleep 0.02; done",
        );
        screen.until(&t, &id, "ready", |s| s.text.contains("ready"));
        t.kill(&id).unwrap();
        screen.until(&t, &id, "the exit", |s| s.exit.is_some());
        assert_eq!(screen.exit, Some(7), "the code of the shell's own handler");
    }

    /// Reading on until the output is over must not wait for the programs left behind (CR-002).
    #[test]
    fn pty_kill_gives_the_exit_while_a_program_keeps_the_terminal() {
        let t = Terminals::default();
        let (id, mut screen) = script(
            &t,
            "(trap '' HUP; while sleep 0.05; do echo tick || sleep 1; done) & echo \"child=$!=\"; wait",
        );
        let child = number(&t, &id, &mut screen, "child");
        screen.until(&t, &id, "a tick", |s| s.text.contains("tick"));
        let ended = exits_after_kill(t, &id, &mut screen);
        let left = alive(&child);
        signal(&child, "9");
        assert!(ended, "the exit follows");
        assert!(left, "the program is still there");
    }

    #[test]
    fn pty_kill_leaves_a_program_that_ignores_the_hang_up() {
        let t = Terminals::default();
        let (id, mut screen) = script(
            &t,
            "(trap '' HUP; echo up; exec sleep 60) & echo \"pid=$$=\"; echo \"child=$!=\"; wait",
        );
        let pid = number(&t, &id, &mut screen, "pid");
        let child = number(&t, &id, &mut screen, "child");
        screen.until(&t, &id, "up", |s| s.text.contains("up"));
        t.kill(&id).unwrap();
        t.kill_all();
        let (shell_left, child_left) = (alive(&pid), alive(&child));
        signal(&child, "9");
        assert!(!shell_left, "the shell is gone");
        assert!(child_left, "its program is still there");
    }
}
