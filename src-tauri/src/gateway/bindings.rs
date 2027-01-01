//! The IPC contract as TypeScript (ADR-0002, docs/ARCHITECTURE.md §Gateway): the types the
//! commands exchange, rendered by `ts-rs`, and [`COMMANDS`], every command with its argument
//! and result types. The `bindings` test compares them with `src/lib/ipc/generated/` and fails
//! when those files are stale; `SEMOLA_BLESS_BINDINGS=1` rewrites them. Test builds only.

use semola_core::{content, encoding, ipc_error};
use std::path::PathBuf;
use ts_rs::{Config, TS};

/// A TypeScript type: rendered from a Rust type, or written as is.
#[derive(Clone, Copy)]
pub enum Ty {
    Rust(fn(&Config) -> String),
    Lit(&'static str),
}

impl Ty {
    fn render(self, cfg: &Config) -> String {
        match self {
            Ty::Rust(name) => name(cfg),
            Ty::Lit(text) => text.to_string(),
        }
    }
}

fn ty<T: TS>() -> Ty {
    Ty::Rust(<T as TS>::name)
}

/// One argument as the front end sends it (camelCase name); `optional` for `Option` arguments.
#[derive(Clone, Copy)]
pub struct Arg {
    pub name: &'static str,
    pub ty: Ty,
    pub optional: bool,
}

/// One command: its name, arguments and result (the `Ok` type; every error is an `IpcError`).
pub struct Command {
    pub name: &'static str,
    pub args: Vec<Arg>,
    pub result: Ty,
}

fn arg(name: &'static str, ty: Ty) -> Arg {
    Arg {
        name,
        ty,
        optional: false,
    }
}

fn opt(name: &'static str, ty: Ty) -> Arg {
    Arg {
        name,
        ty,
        optional: true,
    }
}

fn cmd(name: &'static str, args: Vec<Arg>, result: Ty) -> Command {
    Command { name, args, result }
}

const VOID: Ty = Ty::Lit("void");
const JSON_OBJECT: Ty = Ty::Lit("Record<string, unknown>");

/// Every command the gateway registers, in the order of `generate_handler!` in `lib.rs`.
pub fn commands() -> Vec<Command> {
    let s = ty::<String>;
    let id = ty::<u64>;
    let picked = ty::<Option<String>>;
    vec![
        cmd("get_app_info", vec![], ty::<super::app::AppInfo>()),
        cmd("read_settings", vec![arg("file", s())], JSON_OBJECT),
        cmd(
            "write_settings",
            vec![arg("file", s()), arg("json", JSON_OBJECT)],
            VOID,
        ),
        cmd(
            "read_workspace_state",
            vec![
                opt("file", ty::<Option<String>>()),
                arg("folders", ty::<Vec<String>>()),
            ],
            JSON_OBJECT,
        ),
        cmd(
            "write_workspace_state",
            vec![
                opt("file", ty::<Option<String>>()),
                arg("folders", ty::<Vec<String>>()),
                arg("section", s()),
                arg("json", JSON_OBJECT),
            ],
            VOID,
        ),
        cmd("read_session", vec![], JSON_OBJECT),
        cmd(
            "write_session",
            vec![arg("section", s()), arg("json", JSON_OBJECT)],
            VOID,
        ),
        cmd(
            "list_user_themes",
            vec![],
            ty::<semola_settings::UserThemes>(),
        ),
        cmd(
            "list_syntax_palettes",
            vec![],
            ty::<semola_settings::SyntaxPalettes>(),
        ),
        cmd(
            "write_syntax_palette",
            vec![arg("id", s()), arg("json", JSON_OBJECT)],
            VOID,
        ),
        cmd("delete_syntax_palette", vec![arg("id", s())], VOID),
        cmd(
            "read_file",
            vec![
                arg("path", s()),
                opt("encoding", s()),
                opt("limits", ty::<semola_files::large::Limits>()),
            ],
            ty::<semola_files::ReadResult>(),
        ),
        cmd(
            "read_file_chunk",
            vec![arg("id", id())],
            ty::<semola_files::large::Chunk>(),
        ),
        cmd("close_large_read", vec![arg("id", id())], VOID),
        cmd(
            "write_file",
            vec![
                arg("path", s()),
                arg("text", s()),
                arg("encoding", s()),
                arg("bom", ty::<bool>()),
                arg("eol", ty::<Option<encoding::Eol>>()),
            ],
            ty::<semola_files::WriteResult>(),
        ),
        cmd(
            "write_begin",
            vec![
                arg("path", s()),
                arg("encoding", s()),
                arg("bom", ty::<bool>()),
                arg("eol", ty::<encoding::Eol>()),
            ],
            id(),
        ),
        cmd("write_chunk", vec![arg("id", id()), arg("text", s())], VOID),
        cmd(
            "write_commit",
            vec![arg("id", id())],
            ty::<semola_files::WriteResult>(),
        ),
        cmd("write_abort", vec![arg("id", id())], VOID),
        cmd("get_startup_files", vec![], ty::<Vec<String>>()),
        cmd(
            "get_startup_workspace",
            vec![],
            ty::<super::app::StartupWorkspace>(),
        ),
        cmd(
            "list_dir",
            vec![arg("path", s())],
            ty::<semola_workspace::Listing>(),
        ),
        cmd(
            "create_entry",
            vec![
                arg("parent", s()),
                arg("name", s()),
                arg("kind", ty::<semola_workspace::NewEntryKind>()),
            ],
            ty::<semola_workspace::Created>(),
        ),
        cmd(
            "rename_file",
            vec![
                arg("path", s()),
                arg("newName", s()),
                arg("replace", ty::<bool>()),
            ],
            s(),
        ),
        cmd(
            "open_workspace",
            vec![arg("path", s()), opt("source", s())],
            ty::<Option<semola_workspace::Workspace>>(),
        ),
        cmd(
            "save_workspace",
            vec![arg("path", s()), arg("json", JSON_OBJECT)],
            s(),
        ),
        cmd("remove_root", vec![arg("path", s())], ty::<bool>()),
        cmd(
            "follow_renamed_folders",
            vec![],
            ty::<Vec<semola_workspace::RenamedFolder>>(),
        ),
        cmd(
            "set_watched",
            vec![
                arg("roots", ty::<Vec<String>>()),
                arg("files", ty::<Vec<String>>()),
                arg("exclude", ty::<Vec<String>>()),
            ],
            ty::<semola_watch::WatchSummary>(),
        ),
        cmd("close_workspace", vec![], VOID),
        cmd("pick_open_file", vec![opt("title", s())], picked()),
        cmd("pick_folder", vec![opt("title", s())], picked()),
        cmd("open_folder", vec![opt("title", s())], picked()),
        cmd(
            "pick_workspace_file",
            vec![
                arg("save", ty::<bool>()),
                opt("title", s()),
                opt("filterName", s()),
                opt("suggestedName", s()),
            ],
            picked(),
        ),
        cmd(
            "pick_save_file",
            vec![opt("title", s()), opt("suggestedName", s())],
            picked(),
        ),
        cmd(
            "confirm_save",
            vec![arg("prompt", ty::<semola_dialogs::SavePrompt>())],
            ty::<semola_dialogs::SaveChoice>(),
        ),
        cmd(
            "question_support",
            vec![],
            ty::<semola_dialogs::questions::QuestionSupport>(),
        ),
        cmd("discard_and_close", vec![], VOID),
        cmd(
            "set_dirty",
            vec![
                arg("dirty", ty::<bool>()),
                opt("prompt", ty::<semola_dialogs::Prompt>()),
            ],
            VOID,
        ),
        cmd(
            "log_content",
            vec![
                arg("kind", ty::<content::ContentKind>()),
                arg("source", s()),
                arg("text", s()),
            ],
            VOID,
        ),
        cmd("get_log_info", vec![], ty::<semola_logs::access::LogInfo>()),
        cmd("list_encodings", vec![], ty::<Vec<String>>()),
        cmd("open_logs_folder", vec![], VOID),
        // The channel argument is a Tauri `Channel<TerminalEvent>`, typed in terminal.ts.
        cmd(
            "terminal_spawn",
            vec![
                opt("cwd", s()),
                arg("cols", ty::<u16>()),
                arg("rows", ty::<u16>()),
                arg("onEvent", Ty::Lit("unknown")),
            ],
            s(),
        ),
        cmd(
            "terminal_write",
            vec![arg("id", s()), arg("data", s())],
            VOID,
        ),
        cmd(
            "terminal_resize",
            vec![
                arg("id", s()),
                arg("cols", ty::<u16>()),
                arg("rows", ty::<u16>()),
            ],
            VOID,
        ),
        cmd(
            "terminal_ack",
            vec![arg("id", s()), arg("bytes", id())],
            VOID,
        ),
        cmd("terminal_kill", vec![arg("id", s())], VOID),
        cmd("open_url", vec![arg("url", s())], VOID),
    ]
}

/// The declared types, each rendered by `ts-rs`.
fn declarations(cfg: &Config) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = [
        (
            <ipc_error::IpcError as TS>::name(cfg),
            <ipc_error::IpcError as TS>::decl(cfg),
        ),
        (
            <ipc_error::IpcErrorCode as TS>::name(cfg),
            <ipc_error::IpcErrorCode as TS>::decl(cfg),
        ),
        (
            <encoding::Eol as TS>::name(cfg),
            <encoding::Eol as TS>::decl(cfg),
        ),
        (
            <content::ContentKind as TS>::name(cfg),
            <content::ContentKind as TS>::decl(cfg),
        ),
        (
            <super::app::AppInfo as TS>::name(cfg),
            <super::app::AppInfo as TS>::decl(cfg),
        ),
        (
            <super::app::StartupWorkspace as TS>::name(cfg),
            <super::app::StartupWorkspace as TS>::decl(cfg),
        ),
        (
            <semola_files::FileText as TS>::name(cfg),
            <semola_files::FileText as TS>::decl(cfg),
        ),
        (
            <semola_files::ReadResult as TS>::name(cfg),
            <semola_files::ReadResult as TS>::decl(cfg),
        ),
        (
            <semola_files::WriteResult as TS>::name(cfg),
            <semola_files::WriteResult as TS>::decl(cfg),
        ),
        (
            <semola_files::large::LargeOpen as TS>::name(cfg),
            <semola_files::large::LargeOpen as TS>::decl(cfg),
        ),
        (
            <semola_files::large::TooLarge as TS>::name(cfg),
            <semola_files::large::TooLarge as TS>::decl(cfg),
        ),
        (
            <semola_files::large::Limits as TS>::name(cfg),
            <semola_files::large::Limits as TS>::decl(cfg),
        ),
        (
            <semola_files::large::Chunk as TS>::name(cfg),
            <semola_files::large::Chunk as TS>::decl(cfg),
        ),
        (
            <semola_dialogs::Prompt as TS>::name(cfg),
            <semola_dialogs::Prompt as TS>::decl(cfg),
        ),
        (
            <semola_dialogs::SavePrompt as TS>::name(cfg),
            <semola_dialogs::SavePrompt as TS>::decl(cfg),
        ),
        (
            <semola_dialogs::SaveChoice as TS>::name(cfg),
            <semola_dialogs::SaveChoice as TS>::decl(cfg),
        ),
        (
            <semola_dialogs::questions::QuestionSupport as TS>::name(cfg),
            <semola_dialogs::questions::QuestionSupport as TS>::decl(cfg),
        ),
        (
            <semola_logs::access::LogInfo as TS>::name(cfg),
            <semola_logs::access::LogInfo as TS>::decl(cfg),
        ),
        (
            <semola_workspace::EntryKind as TS>::name(cfg),
            <semola_workspace::EntryKind as TS>::decl(cfg),
        ),
        (
            <semola_workspace::LinkTarget as TS>::name(cfg),
            <semola_workspace::LinkTarget as TS>::decl(cfg),
        ),
        (
            <semola_workspace::Entry as TS>::name(cfg),
            <semola_workspace::Entry as TS>::decl(cfg),
        ),
        (
            <semola_workspace::Listing as TS>::name(cfg),
            <semola_workspace::Listing as TS>::decl(cfg),
        ),
        (
            <semola_workspace::NewEntryKind as TS>::name(cfg),
            <semola_workspace::NewEntryKind as TS>::decl(cfg),
        ),
        (
            <semola_workspace::Created as TS>::name(cfg),
            <semola_workspace::Created as TS>::decl(cfg),
        ),
        (
            <semola_workspace::RenamedFolder as TS>::name(cfg),
            <semola_workspace::RenamedFolder as TS>::decl(cfg),
        ),
        (
            <semola_workspace::names::NameProblem as TS>::name(cfg),
            <semola_workspace::names::NameProblem as TS>::decl(cfg),
        ),
        (
            <semola_workspace::names::NameIssue as TS>::name(cfg),
            <semola_workspace::names::NameIssue as TS>::decl(cfg),
        ),
        (
            <semola_settings::UserTheme as TS>::name(cfg),
            <semola_settings::UserTheme as TS>::decl(cfg),
        ),
        (
            <semola_settings::UserThemeError as TS>::name(cfg),
            <semola_settings::UserThemeError as TS>::decl(cfg),
        ),
        (
            <semola_settings::UserThemes as TS>::name(cfg),
            <semola_settings::UserThemes as TS>::decl(cfg),
        ),
        (
            <semola_settings::PaletteFile as TS>::name(cfg),
            <semola_settings::PaletteFile as TS>::decl(cfg),
        ),
        (
            <semola_settings::PaletteFileError as TS>::name(cfg),
            <semola_settings::PaletteFileError as TS>::decl(cfg),
        ),
        (
            <semola_settings::SyntaxPalettes as TS>::name(cfg),
            <semola_settings::SyntaxPalettes as TS>::decl(cfg),
        ),
        (
            <semola_watch::ChangeKind as TS>::name(cfg),
            <semola_watch::ChangeKind as TS>::decl(cfg),
        ),
        (
            <semola_watch::Change as TS>::name(cfg),
            <semola_watch::Change as TS>::decl(cfg),
        ),
        (
            <semola_watch::Batch as TS>::name(cfg),
            <semola_watch::Batch as TS>::decl(cfg),
        ),
        (
            <semola_watch::WatchSummary as TS>::name(cfg),
            <semola_watch::WatchSummary as TS>::decl(cfg),
        ),
        (
            <semola_workspace::WorkspaceFolder as TS>::name(cfg),
            <semola_workspace::WorkspaceFolder as TS>::decl(cfg),
        ),
        (
            <semola_workspace::Workspace as TS>::name(cfg),
            <semola_workspace::Workspace as TS>::decl(cfg),
        ),
        (
            <semola_pty::Output as TS>::name(cfg),
            <semola_pty::Output as TS>::decl(cfg),
        ),
    ]
    .into_iter()
    .collect();
    out.sort();
    out
}

const HEADER: &str = "// Generated by the `bindings` test (src-tauri/src/gateway/bindings.rs). Do not edit:\n// change the Rust types, then run `SEMOLA_BLESS_BINDINGS=1 cargo test --manifest-path src-tauri/Cargo.toml bindings`.\n";

/// `ts-rs` settings: 64-bit integers are JavaScript numbers (sizes and ids stay far below 2^53).
pub fn config() -> Config {
    Config::new().with_large_int("number")
}

/// `types.ts`: every declared type.
pub fn render_types(cfg: &Config) -> String {
    let mut out = String::from(HEADER);
    for (_, decl) in declarations(cfg) {
        out.push('\n');
        out.push_str("export ");
        out.push_str(&decl);
        out.push('\n');
    }
    out
}

/// `commands.ts`: every command name with its argument object and result type.
pub fn render_commands(cfg: &Config) -> String {
    let declared: Vec<String> = declarations(cfg).into_iter().map(|(n, _)| n).collect();
    let mut body = String::from("export interface Commands {\n");
    for c in commands() {
        let args = if c.args.is_empty() {
            "Record<string, never>".to_string()
        } else {
            let fields: Vec<String> = c
                .args
                .iter()
                .map(|a| {
                    format!(
                        "{}{}: {}",
                        a.name,
                        if a.optional { "?" } else { "" },
                        a.ty.render(cfg)
                    )
                })
                .collect();
            format!("{{ {} }}", fields.join("; "))
        };
        body.push_str(&format!(
            "  {}: {{ args: {}; result: {} }};\n",
            c.name,
            args,
            c.result.render(cfg)
        ));
    }
    body.push_str("}\n\nexport type CommandName = keyof Commands;\n");
    let words: std::collections::HashSet<&str> = body
        .split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '_')
        .collect();
    let used: Vec<&str> = declared
        .iter()
        .map(String::as_str)
        .filter(|n| words.contains(n))
        .collect();
    format!(
        "{HEADER}\nimport type {{ {} }} from \"./types\";\n\n{body}",
        used.join(", ")
    )
}

/// `src/lib/ipc/generated`.
pub fn generated_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src/lib/ipc/generated")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bindings_are_current() {
        let cfg = config();
        let dir = generated_dir();
        let files = [
            ("types.ts", render_types(&cfg)),
            ("commands.ts", render_commands(&cfg)),
        ];
        let bless = std::env::var("SEMOLA_BLESS_BINDINGS").is_ok_and(|v| v == "1");
        let mut stale = Vec::new();
        for (name, text) in &files {
            let path = dir.join(name);
            if bless {
                std::fs::create_dir_all(&dir).unwrap();
                std::fs::write(&path, text).unwrap();
                continue;
            }
            // A checkout may turn LF into CRLF (Windows); the content is what counts.
            let on_disk = std::fs::read_to_string(&path)
                .unwrap_or_default()
                .replace("\r\n", "\n");
            if &on_disk != text {
                stale.push(*name);
            }
        }
        assert!(
            stale.is_empty(),
            "src/lib/ipc/generated is stale ({}): run SEMOLA_BLESS_BINDINGS=1 cargo test --manifest-path src-tauri/Cargo.toml bindings",
            stale.join(", ")
        );
    }

    #[test]
    fn every_command_is_listed_once() {
        let names: Vec<&str> = commands().iter().map(|c| c.name).collect();
        let mut unique = names.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), names.len());
        assert_eq!(names.len(), 49);
    }
}
