//! Gateway (ADR-0002, docs/ARCHITECTURE.md): every Tauri command the front end calls. A command
//! checks and converts its arguments, calls one BE4FE module (or the Session), maps the result
//! to `Result<T, IpcError>` and writes the activity-log event. No logic of its own.

/// Every command of the gateway, for `invoke_handler`: the app and the contract test
/// (`gateway::contract`) register the same list. Names as the front end calls them.
macro_rules! invoke_handler {
    () => {
        tauri::generate_handler![
            crate::gateway::app::get_app_info,
            crate::gateway::settings::read_settings,
            crate::gateway::settings::read_workspace_state,
            crate::gateway::settings::write_workspace_state,
            crate::gateway::settings::read_session,
            crate::gateway::settings::write_session,
            crate::gateway::settings::write_settings,
            crate::gateway::settings::list_user_themes,
            crate::gateway::settings::list_syntax_palettes,
            crate::gateway::settings::write_syntax_palette,
            crate::gateway::settings::delete_syntax_palette,
            crate::gateway::files::read_file,
            crate::gateway::files::read_file_chunk,
            crate::gateway::files::close_large_read,
            crate::gateway::files::write_file,
            crate::gateway::files::write_begin,
            crate::gateway::files::write_chunk,
            crate::gateway::files::write_commit,
            crate::gateway::files::write_abort,
            crate::gateway::app::get_startup_files,
            crate::gateway::app::get_startup_workspace,
            crate::gateway::workspace::list_dir,
            crate::gateway::workspace::create_entry,
            crate::gateway::workspace::rename_file,
            crate::gateway::workspace::open_workspace,
            crate::gateway::workspace::save_workspace,
            crate::gateway::workspace::remove_root,
            crate::gateway::workspace::follow_renamed_folders,
            crate::gateway::workspace::close_workspace,
            crate::gateway::dialogs::pick_open_file,
            crate::gateway::dialogs::pick_folder,
            crate::gateway::project::open_folder,
            crate::gateway::dialogs::pick_workspace_file,
            crate::gateway::dialogs::pick_save_file,
            crate::gateway::dialogs::confirm_save,
            crate::gateway::dialogs::question_support,
            crate::gateway::dialogs::discard_and_close,
            crate::gateway::dialogs::set_dirty,
            crate::gateway::logs::log_content,
            crate::gateway::logs::get_log_info,
            crate::gateway::files::list_encodings,
            crate::gateway::logs::open_logs_folder,
            crate::gateway::watch::set_watched,
            crate::gateway::terminal::terminal_spawn,
            crate::gateway::terminal::terminal_write,
            crate::gateway::terminal::terminal_resize,
            crate::gateway::terminal::terminal_ack,
            crate::gateway::terminal::terminal_kill,
            crate::gateway::terminal::open_url,
        ]
    };
}

pub mod app;
#[cfg(test)]
pub mod bindings;
#[cfg(test)]
mod contract;
pub mod dialogs;
pub mod files;
pub mod logs;
pub mod page;
pub mod project;
pub mod settings;
pub mod terminal;
pub mod watch;
pub mod window;
pub mod workspace;
