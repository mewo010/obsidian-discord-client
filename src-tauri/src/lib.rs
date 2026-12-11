//! Pure-Rust core of Obsidian. This crate has no Tauri dependency, so the
//! models, REST client and token helpers can be built and tested anywhere.
//! The desktop window and the gateway live in the binary.

pub mod api;
pub mod config;
pub mod models;
pub mod secret;
