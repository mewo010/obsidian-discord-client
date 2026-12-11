use std::fs;
use std::path::PathBuf;

/// The folder for small local files (account labels, the install client id).
/// The token itself never goes here; it lives in the Windows Credential Manager.
pub fn app_config_dir() -> Result<PathBuf, String> {
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
    }
    .ok_or_else(|| "Could not find the app config folder.".to_string())?;
    let dir = base.join("obsidian-discord-client");
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not create the app config folder: {error}"))?;
    Ok(dir)
}

/// A random id that stays the same for this install, used in X-Super-Properties.
pub fn client_uuid() -> Result<String, String> {
    let path = app_config_dir()?.join("client_uuid");
    if let Ok(value) = fs::read_to_string(&path) {
        let value = value.trim().to_string();
        if !value.is_empty() {
            return Ok(value);
        }
    }
    let value = uuid::Uuid::new_v4().to_string();
    fs::write(&path, &value).map_err(|error| format!("Could not save the client id: {error}"))?;
    Ok(value)
}
