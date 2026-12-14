//! Watermark flow control (m1-terminal-backend, THINK decision 1; KB §e, [S34]): the front end
//! acknowledges the bytes it has written to the screen; above [`HIGH`] bytes not yet
//! acknowledged the reader stops reading, so the pseudo-terminal and then the program block,
//! until acknowledgements bring the count down to [`LOW`].

use std::sync::{Condvar, Mutex, MutexGuard};

/// Above this many bytes not yet acknowledged, reading pauses.
pub const HIGH: usize = 100_000;
/// At or below this many, reading resumes.
pub const LOW: usize = 10_000;

#[derive(Debug, Default)]
struct State {
    unacked: usize,
    paused: bool,
    closed: bool,
}

#[derive(Debug, Default)]
pub struct FlowGate {
    state: Mutex<State>,
    resumed: Condvar,
}

impl FlowGate {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Notes `bytes` sent to the front end.
    pub fn sent(&self, bytes: usize) {
        let mut s = self.lock();
        s.unacked = s.unacked.saturating_add(bytes);
        if s.unacked > HIGH {
            s.paused = true;
        }
    }

    /// Notes `bytes` acknowledged by the front end.
    pub fn ack(&self, bytes: usize) {
        let mut s = self.lock();
        s.unacked = s.unacked.saturating_sub(bytes);
        if s.paused && s.unacked <= LOW {
            s.paused = false;
            self.resumed.notify_all();
        }
    }

    /// Waits while paused; `false` once the gate is closed (the terminal is ending).
    pub fn wait(&self) -> bool {
        let mut s = self.lock();
        while s.paused && !s.closed {
            s = self.resumed.wait(s).unwrap_or_else(|e| e.into_inner());
        }
        !s.closed
    }

    /// Releases a paused reader for good.
    pub fn close(&self) {
        self.lock().closed = true;
        self.resumed.notify_all();
    }

    pub fn unacked(&self) -> usize {
        self.lock().unacked
    }

    pub fn is_paused(&self) -> bool {
        self.lock().paused
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn pauses_above_high_and_resumes_at_low() {
        let g = FlowGate::default();
        g.sent(HIGH);
        assert!(!g.is_paused(), "at HIGH it still reads");
        g.sent(1);
        assert!(g.is_paused());
        g.ack(HIGH + 1 - LOW - 1);
        assert!(g.is_paused(), "above LOW it stays paused");
        g.ack(1);
        assert_eq!(g.unacked(), LOW);
        assert!(!g.is_paused());
        assert!(g.wait());
    }

    #[test]
    fn more_acks_than_sent_never_underflow() {
        let g = FlowGate::default();
        g.sent(10);
        g.ack(50);
        assert_eq!(g.unacked(), 0);
    }

    #[test]
    fn a_paused_reader_waits_for_acks_and_close_releases_it() {
        let g = Arc::new(FlowGate::default());
        g.sent(HIGH + 1);
        let reader = {
            let g = Arc::clone(&g);
            std::thread::spawn(move || g.wait())
        };
        std::thread::sleep(Duration::from_millis(50));
        assert!(!reader.is_finished(), "paused");
        g.ack(HIGH);
        assert!(reader.join().unwrap(), "resumed by acks");

        g.sent(HIGH + 1);
        let reader = {
            let g = Arc::clone(&g);
            std::thread::spawn(move || g.wait())
        };
        std::thread::sleep(Duration::from_millis(50));
        g.close();
        assert!(!reader.join().unwrap(), "released by close");
    }
}
