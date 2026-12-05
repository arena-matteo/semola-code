//! Redaction of passwords, usernames and session tokens (owner decision, EV-002).
//!
//! Applied in Rust to every log message before it is written, whatever its origin, and to
//! terminal session logs. Best effort: it recognizes the common shapes listed below, not every
//! possible secret.

use regex::{Captures, Regex};
use std::sync::OnceLock;

/// Replacement for a secret value.
pub const REDACTED: &str = "[REDACTED]";
/// Replacement for the OS account name.
pub const USER_PLACEHOLDER: &str = "<user>";

/// Parts of a variable or key name that mark its value as secret.
const SENSITIVE_PARTS: &[&str] = &[
    "PASS",
    "PWD",
    "SECRET",
    "TOKEN",
    "KEY",
    "AUTH",
    "CREDENTIAL",
    "SESSION",
    "COOKIE",
    "USER",
    "LOGNAME",
];
/// Names that contain a sensitive part but hold no secret (current and previous directory).
const NOT_SENSITIVE: &[&str] = &["PWD", "OLDPWD"];

/// True when a variable or key with this name holds a secret (case-insensitive).
pub fn is_sensitive_name(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    !NOT_SENSITIVE.contains(&upper.as_str()) && SENSITIVE_PARTS.iter().any(|p| upper.contains(p))
}

/// Characters that, next to the account name, make it part of a longer name (`semola-code`).
fn is_name_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-' | '.')
}

/// Redacts secrets in text. Build it once: the patterns are compiled in [`Redactor::new`].
pub struct Redactor {
    user: Option<String>,
    user_case_insensitive: bool,
    header: Regex,
    url_userinfo: Regex,
    jwt: Regex,
    token: Regex,
    json_pair: Regex,
    plain_pair: Regex,
}

impl Redactor {
    /// `user` is the OS account name to hide; names shorter than 2 characters are ignored.
    pub fn new(user: Option<String>, user_case_insensitive: bool) -> Self {
        let re = |p: &str| Regex::new(p).expect("valid redaction pattern");
        Redactor {
            user: user.filter(|u| u.chars().count() >= 2),
            user_case_insensitive,
            header: re(r"(?i)\b((?:proxy-)?authorization|set-cookie|cookie)(\s*:\s*)([^\r\n]+)"),
            url_userinfo: re(r"\b([a-zA-Z][a-zA-Z0-9+.-]*://)[^/\s:@]+(?::[^/\s@]*)?@"),
            jwt: re(r"\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*"),
            token: re(concat!(
                r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}",
                r"|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,})\b"
            )),
            json_pair: re(r#""([^"\\]{1,100})"(\s*:\s*)"(?:[^"\\]|\\.)*""#),
            plain_pair: re(
                r#"\b([A-Za-z_][\w.-]{0,99})(\s*[=:]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;&]+)"#,
            ),
        }
    }

    /// Account name from `USER` (Unix), `USERNAME` (Windows) or `LOGNAME`.
    pub fn from_env() -> Self {
        let user = ["USER", "USERNAME", "LOGNAME"]
            .iter()
            .filter_map(|v| std::env::var(v).ok())
            .find(|u| !u.trim().is_empty());
        Redactor::new(user, cfg!(windows))
    }

    /// Text with every recognized secret replaced; applying it twice changes nothing more.
    pub fn redact(&self, text: &str) -> String {
        let s = self
            .header
            .replace_all(text, |c: &Captures| format!("{}{}{REDACTED}", &c[1], &c[2]));
        let s = self
            .url_userinfo
            .replace_all(&s, |c: &Captures| format!("{}{REDACTED}@", &c[1]));
        let s = self.jwt.replace_all(&s, REDACTED);
        let s = self.token.replace_all(&s, REDACTED);
        let s = self.json_pair.replace_all(&s, |c: &Captures| {
            if is_sensitive_name(&c[1]) {
                format!("\"{}\"{}\"{REDACTED}\"", &c[1], &c[2])
            } else {
                c[0].to_string()
            }
        });
        let s = self.plain_pair.replace_all(&s, |c: &Captures| {
            if is_sensitive_name(&c[1]) {
                format!("{}{}{REDACTED}", &c[1], &c[2])
            } else {
                c[0].to_string()
            }
        });
        self.replace_user(&s)
    }

    /// Value of an environment variable as it may be logged.
    pub fn redact_env_var(&self, name: &str, value: &str) -> String {
        if is_sensitive_name(name) {
            REDACTED.to_string()
        } else {
            self.redact(value)
        }
    }

    fn replace_user(&self, text: &str) -> String {
        let Some(user) = &self.user else {
            return text.to_string();
        };
        let (hay, needle) = if self.user_case_insensitive {
            (text.to_lowercase(), user.to_lowercase())
        } else {
            (text.to_string(), user.clone())
        };
        if hay.len() != text.len() {
            // Lowercasing changed byte lengths (rare Unicode); fall back to exact matching.
            return self.replace_user_exact(text, user);
        }
        let mut out = String::with_capacity(text.len());
        let mut last = 0;
        for (start, _) in hay.match_indices(needle.as_str()) {
            let end = start + needle.len();
            if start < last {
                continue;
            }
            let before = text[..start].chars().next_back();
            let after = text[end..].chars().next();
            if before.is_some_and(is_name_char) || after.is_some_and(is_name_char) {
                continue;
            }
            out.push_str(&text[last..start]);
            out.push_str(USER_PLACEHOLDER);
            last = end;
        }
        out.push_str(&text[last..]);
        out
    }

    fn replace_user_exact(&self, text: &str, user: &str) -> String {
        Redactor {
            user: Some(user.to_string()),
            user_case_insensitive: false,
            ..Redactor::new(None, false)
        }
        .replace_user(text)
    }
}

/// Redactor for this process, built from the environment on first use.
pub fn global() -> &'static Redactor {
    static REDACTOR: OnceLock<Redactor> = OnceLock::new();
    REDACTOR.get_or_init(Redactor::from_env)
}

/// Hides what is typed in a terminal after a password, passphrase or PIN prompt, until Enter.
/// Feed it the terminal output with [`PromptFilter::observe_output`] and the typed input with
/// [`PromptFilter::filter_input`]. Hidden input is replaced by one [`REDACTED`] at Enter, so its
/// length is not logged either.
pub struct PromptFilter {
    prompt: Regex,
    hiding: bool,
    hidden_any: bool,
}

impl Default for PromptFilter {
    fn default() -> Self {
        PromptFilter {
            prompt: Regex::new(r"(?i)(?:password|passphrase|\bpin\b)[^\r\n]*:\s*$")
                .expect("valid prompt pattern"),
            hiding: false,
            hidden_any: false,
        }
    }
}

impl PromptFilter {
    /// Notes terminal output; a prompt on its last line starts hiding the input.
    pub fn observe_output(&mut self, output: &str) {
        let last_line = output
            .rsplit(['\n', '\r'])
            .find(|l| !l.trim().is_empty())
            .unwrap_or("");
        if self.prompt.is_match(last_line) {
            self.hiding = true;
        }
    }

    /// Typed input as it may be logged.
    pub fn filter_input(&mut self, input: &str) -> String {
        let mut out = String::with_capacity(input.len());
        for c in input.chars() {
            if !self.hiding {
                out.push(c);
            } else if c == '\r' || c == '\n' {
                if self.hidden_any {
                    out.push_str(REDACTED);
                }
                out.push(c);
                self.hiding = false;
                self.hidden_any = false;
            } else {
                self.hidden_any = true;
            }
        }
        out
    }

    /// True while input is being hidden.
    pub fn is_hiding(&self) -> bool {
        self.hiding
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r() -> Redactor {
        Redactor::new(Some("semola".into()), false)
    }

    const REDACTED_SAMPLES: &[(&str, &str)] = &[
        ("password=hunter2", "password=[REDACTED]"),
        ("DB_PASS: \"two words\"", "DB_PASS: [REDACTED]"),
        ("--password='a b' --verbose", "--password=[REDACTED] --verbose"),
        ("user.name=Matteo", "user.name=[REDACTED]"),
        (r#"{"apiKey": "abc123", "editor.fontSize": 14}"#, r#"{"apiKey": "[REDACTED]", "editor.fontSize": 14}"#),
        (r#"{"session_token":"a\"b"}"#, r#"{"session_token":"[REDACTED]"}"#),
        ("Authorization: Bearer abc.def", "Authorization: [REDACTED]"),
        ("proxy-authorization: Basic Zm9vOmJhcg==", "proxy-authorization: [REDACTED]"),
        ("Cookie: a=1; b=2\nnext line", "Cookie: [REDACTED]\nnext line"),
        ("Set-Cookie: sid=xyz; Path=/", "Set-Cookie: [REDACTED]"),
        ("git clone https://alice:s3cret@example.com/r.git", "git clone https://[REDACTED]@example.com/r.git"),
        ("ssh://bob@host/repo", "ssh://[REDACTED]@host/repo"),
        (
            "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U end",
            "jwt [REDACTED] end",
        ),
        ("ghp_abcdefghijklmnopqrstuvwxyz0123 used", "[REDACTED] used"),
        ("github_pat_11ABCDEFG0123456789_abcdefghij", "[REDACTED]"),
        ("xoxb-1234567890-abcdef", "[REDACTED]"),
        ("aws AKIAIOSFODNN7EXAMPLE", "aws [REDACTED]"),
        ("sk-proj-abcdefghijklmnopqrstuvwx", "[REDACTED]"),
        ("/home/semola/Documents/x.txt", "/home/<user>/Documents/x.txt"),
        ("owner: semola", "owner: <user>"),
        ("PWD=/home/semola/p", "PWD=/home/<user>/p"),
    ];

    const UNCHANGED_SAMPLES: &[&str] = &[
        "editor.fontSize=14",
        r#"{"editor.fontSize": 14, "ui.language": "it"}"#,
        "https://example.com/path?q=1&page=2",
        "Error: file not found",
        "Password changed successfully",
        "the token was rotated",
        "monkey business",
        "12:30:45 started",
        "PWD=/opt/x OLDPWD=/tmp",
        "~/Documents/workspace/semola-code/src-tauri",
        "semola.log and xsemola and semola_x",
        "app.start {\"launch\":\"6b142a93-1a2b\",\"portable\":true}",
    ];

    #[test]
    fn redact_masks_every_sample_shape() {
        let r = r();
        for (input, expected) in REDACTED_SAMPLES {
            assert_eq!(r.redact(input), *expected, "input: {input}");
        }
    }

    #[test]
    fn redact_leaves_ordinary_text_alone() {
        let r = r();
        for input in UNCHANGED_SAMPLES {
            assert_eq!(r.redact(input), *input);
        }
    }

    #[test]
    fn redact_is_idempotent() {
        let r = r();
        for input in REDACTED_SAMPLES
            .iter()
            .map(|(i, _)| *i)
            .chain(UNCHANGED_SAMPLES.iter().copied())
        {
            let once = r.redact(input);
            assert_eq!(r.redact(&once), once, "input: {input}");
        }
    }

    #[test]
    fn redact_sensitive_names() {
        for name in [
            "GITHUB_TOKEN",
            "AWS_SECRET_ACCESS_KEY",
            "DB_PASSWORD",
            "MYSQL_PWD",
            "USER",
            "USERNAME",
            "LOGNAME",
            "SSH_AUTH_SOCK",
            "XDG_SESSION_ID",
            "HTTP_COOKIE",
            "DOCKER_CREDENTIAL",
            "apiKey",
        ] {
            assert!(is_sensitive_name(name), "{name}");
        }
        for name in [
            "PWD",
            "OLDPWD",
            "pwd",
            "PATH",
            "HOME",
            "LANG",
            "SHELL",
            "TERM",
            "editor.fontSize",
        ] {
            assert!(!is_sensitive_name(name), "{name}");
        }
    }

    #[test]
    fn redact_env_values() {
        let r = r();
        assert_eq!(r.redact_env_var("GITHUB_TOKEN", "anything"), REDACTED);
        assert_eq!(r.redact_env_var("USER", "semola"), REDACTED);
        assert_eq!(r.redact_env_var("HOME", "/home/semola"), "/home/<user>");
        assert_eq!(
            r.redact_env_var("PATH", "/usr/bin:/home/semola/.cargo/bin"),
            "/usr/bin:/home/<user>/.cargo/bin"
        );
        assert_eq!(r.redact_env_var("LANG", "it_IT.UTF-8"), "it_IT.UTF-8");
    }

    #[test]
    fn redact_user_name_case_rules() {
        assert_eq!(r().redact("/home/Semola"), "/home/Semola");
        let windows = Redactor::new(Some("Semola".into()), true);
        assert_eq!(
            windows.redact(r"C:\Users\semola\AppData"),
            r"C:\Users\<user>\AppData"
        );
        assert_eq!(Redactor::new(Some("x".into()), false).redact("x y"), "x y");
        assert_eq!(
            Redactor::new(None, false).redact("/home/semola"),
            "/home/semola"
        );
    }

    #[test]
    fn redact_terminal_input_after_password_prompts() {
        for prompt in [
            "[sudo] password for semola: ",
            "Password:",
            "Enter passphrase for key '/home/semola/.ssh/id_ed25519': ",
            "Enter PIN: ",
            "output\r\nPassword: ",
        ] {
            let mut f = PromptFilter::default();
            f.observe_output(prompt);
            assert!(f.is_hiding(), "{prompt}");
            let typed: String = "hunter2\r"
                .chars()
                .map(|c| f.filter_input(&c.to_string()))
                .collect();
            assert_eq!(typed, "[REDACTED]\r", "{prompt}");
            assert!(!f.is_hiding());
            assert_eq!(f.filter_input("ls -la\r"), "ls -la\r");
        }
        let mut f = PromptFilter::default();
        f.observe_output("[sudo] password for semola: ");
        assert_eq!(f.filter_input("pw\nnext"), "[REDACTED]\nnext");
        f.observe_output("Password: ");
        assert_eq!(
            f.filter_input("\r"),
            "\r",
            "an empty answer logs nothing hidden"
        );
    }

    #[test]
    fn redact_terminal_ordinary_output_does_not_hide_input() {
        for output in [
            "Password changed successfully\n$ ",
            "spinning: done\n$ ",
            "$ ",
            "passwd: all ok\n> ",
        ] {
            let mut f = PromptFilter::default();
            f.observe_output(output);
            assert!(!f.is_hiding(), "{output}");
            assert_eq!(f.filter_input("echo hi\r"), "echo hi\r");
        }
    }
}
