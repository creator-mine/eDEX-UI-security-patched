use sha2::{Digest, Sha256};

fn main() {
    // Match the exact backend bundled into this executable. An unsigned build
    // can expose a match, but it does not establish a trusted publisher.
    let backend = "../backend/target/release/edexd.exe";
    println!("cargo:rerun-if-changed={backend}");
    println!("cargo:rerun-if-env-changed=EDEX_ISOLATED_PREVIEW");
    if std::env::var("EDEX_ISOLATED_PREVIEW").as_deref() == Ok("1") {
        println!("cargo:rustc-env=EDEX_ISOLATED_PREVIEW=1");
    }
    if let Ok(mut file) = std::fs::File::open(backend) {
        let mut hasher = Sha256::new();
        if std::io::copy(&mut file, &mut hasher).is_ok() {
            println!("cargo:rustc-env=EDEX_DAEMON_SHA256={:x}", hasher.finalize());
        }
    }
    let manifest = tauri_build::AppManifest::new().commands(&[
        "shell_win_minimize",
        "shell_win_is_fullscreen",
        "shell_win_set_fullscreen",
        "shell_win_is_maximized",
        "shell_win_unmaximize",
        "shell_win_get_size",
        "shell_win_set_size",
        "shell_win_get_bounds",
        "shell_win_set_bounds",
        "shell_win_toggle_devtools",
        "shell_get_displays",
        "shell_clipboard_read_text",
        "shell_clipboard_write_text",
        "shell_open_path",
        "shell_open_external",
        "shell_pick_folder",
        "shell_shortcuts_register",
        "shell_shortcuts_unregister_all",
        "shell_last_window_state_save",
        "shell_app_focus",
        "shell_app_quit",
        "shell_app_relaunch",
        "shell_dash_open",
        "shell_dash_presence",
        "shell_dash_publish",
        "shell_dash_record",
        "shell_dash_snapshot",
        "shell_dash_window",
        "shell_dash_configure",
        "shell_dash_peer",
        "shell_dash_security",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to build Tauri context");
}
