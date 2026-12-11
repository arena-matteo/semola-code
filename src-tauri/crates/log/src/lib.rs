//! Semola Code BE4FE module `logs` (ADR-0002, docs/ARCHITECTURE.md): where the activity logs
//! are and what this run writes (`access`), and how old logs are removed (`retention`). It depends
//! on `semola-core` only.

pub mod access;
pub mod retention;
