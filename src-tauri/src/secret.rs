use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::config;

pub const SERVICE: &str = "obsidian-discord-client";
pub const DEFAULT_ACCOUNT: &str = "default";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountLabel {
    pub account: String,
    pub label: String,
}

/// Reads the stored token. `Ok(None)` means no token is saved for this account.
pub fn load_token(account: &str) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        use keyring::Error;
        match entry(account)?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(format!("Could not read the saved token: {error}")),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = account;
        Err(unsupported())
    }
}

pub fn save_token(account: &str, token: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        entry(account)?
            .set_password(token)
            .map_err(|error| format!("Could not save the token: {error}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (account, token);
        Err(unsupported())
    }
}

pub fn delete_token(account: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use keyring::Error;
        match entry(account)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("Could not delete the saved token: {error}")),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = account;
        Err(unsupported())
    }
}

#[cfg(windows)]
fn entry(account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, account)
        .map_err(|error| format!("Could not open the Windows Credential Manager: {error}"))
}

#[cfg(not(windows))]
fn unsupported() -> String {
    "Secure token storage is available only in the Windows build.".to_string()
}

fn accounts_path() -> Result<std::path::PathBuf, String> {
    Ok(config::app_config_dir()?.join("accounts.json"))
}

pub fn accounts() -> Vec<AccountLabel> {
    match accounts_path() {
        Ok(path) => read_accounts(&path),
        Err(_) => Vec::new(),
    }
}

/// Remembers the display name of a saved account. The list is only for the UI,
/// so a failure here never blocks the login.
pub fn remember_account(account: &str, label: &str) -> Result<(), String> {
    let path = accounts_path()?;
    let list = upsert_account(read_accounts(&path), account, label);
    write_accounts(&path, &list)
}

pub(crate) fn upsert_account(
    mut list: Vec<AccountLabel>,
    account: &str,
    label: &str,
) -> Vec<AccountLabel> {
    let label = label.trim().to_string();
    match list.iter_mut().find(|item| item.account == account) {
        Some(item) => item.label = label,
        None => list.push(AccountLabel {
            account: account.to_string(),
            label,
        }),
    }
    list
}

pub(crate) fn read_accounts(path: &Path) -> Vec<AccountLabel> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<AccountLabel>>(&text).ok())
        .unwrap_or_default()
}

pub(crate) fn write_accounts(path: &Path, accounts: &[AccountLabel]) -> Result<(), String> {
    let text = serde_json::to_string_pretty(accounts)
        .map_err(|error| format!("Could not encode the account list: {error}"))?;
    fs::write(path, text).map_err(|error| format!("Could not save the account list: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("obsidian-secret-test-{name}.json"))
    }

    #[test]
    fn account_list_round_trips() {
        let path = temp_path("round-trip");
        let _ = fs::remove_file(&path);
        let list = upsert_account(Vec::new(), DEFAULT_ACCOUNT, "Mewo");
        write_accounts(&path, &list).expect("write");
        let read = read_accounts(&path);
        assert_eq!(read.len(), 1);
        assert_eq!(read[0].account, DEFAULT_ACCOUNT);
        assert_eq!(read[0].label, "Mewo");
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn account_list_updates_in_place() {
        let list = upsert_account(Vec::new(), "a", "First");
        let list = upsert_account(list, "b", "Second");
        let list = upsert_account(list, "a", "First again");
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].label, "First again");
        assert_eq!(list[1].account, "b");
    }

    #[test]
    fn missing_file_is_an_empty_list() {
        assert!(read_accounts(&temp_path("does-not-exist")).is_empty());
    }
}
