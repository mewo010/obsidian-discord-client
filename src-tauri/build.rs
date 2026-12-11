fn main() {
    // tauri-build is a Windows-only dependency, so non-Windows test builds of the
    // core library do not need any system GTK/WebKit packages.
    #[cfg(windows)]
    tauri_build::build();
}
