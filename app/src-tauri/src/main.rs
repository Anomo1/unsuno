#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{fs, io::Write, path::PathBuf, sync::{atomic::{AtomicU32, Ordering}, Mutex}};
use tauri::{ipc::{InvokeBody, Request}, Manager, State};

/// A plain file name: no folders, no characters Windows refuses, never a reserved device name.
fn safe(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    let (stem, ext) = clean.rsplit_once('.').unwrap_or((&clean, "wav"));
    let ext = if ext == "mp3" { "mp3" } else { "wav" };
    let stem: String = stem.trim().trim_matches('.').chars().take(150).collect();
    let first = stem.split('.').next().unwrap_or("").trim().to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&first.as_str()) || (first.len() == 4 && (first.starts_with("COM") || first.starts_with("LPT")));
    format!("{}{}.{}", if stem.is_empty() || reserved { "song " } else { "" }, stem, ext)
}

/// The one file being written. Songs arrive in pieces because WebView2 dies on a single transfer over about 20 MB.
struct Open { id: u32, file: fs::File, path: PathBuf }
#[derive(Default)]
struct Saves { next: AtomicU32, open: Mutex<Vec<Open>> }

/// Opens a new file in Downloads and never overwrites: a second save becomes "name 2.mp3".
#[tauri::command]
fn save_start(app: tauri::AppHandle, saves: State<'_, Saves>, name: String) -> Result<u32, String> {
    let name = safe(&name);
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let (stem, ext) = name.rsplit_once('.').ok_or("bad file name")?;
    let mut path = dir.join(&name);
    let mut n = 2;
    loop {
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => {
                let id = saves.next.fetch_add(1, Ordering::Relaxed);
                saves.open.lock().map_err(|e| e.to_string())?.push(Open { id, file, path });
                return Ok(id);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => { path = dir.join(format!("{stem} {n}.{ext}")); n += 1; }
            Err(e) => return Err(e.to_string()),
        }
    }
}

#[tauri::command]
async fn save_piece(saves: State<'_, Saves>, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("no audio received".into()) };
    let id: u32 = request.headers().get("id").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).ok_or("no file id")?;
    let mut open = saves.open.lock().map_err(|e| e.to_string())?;
    let o = open.iter_mut().find(|o| o.id == id).ok_or("file is not open")?;
    o.file.write_all(bytes).map_err(|e| e.to_string())
}

/// Closes the file and returns where it is. A failed save (ok = false) leaves no half song behind.
#[tauri::command]
fn save_end(saves: State<'_, Saves>, id: u32, ok: bool) -> Result<String, String> {
    let mut open = saves.open.lock().map_err(|e| e.to_string())?;
    let at = open.iter().position(|o| o.id == id).ok_or("file is not open")?;
    let Open { file, path, .. } = open.remove(at);
    let done = if ok { file.sync_all().map_err(|e| e.to_string()) } else { Ok(()) };
    drop(file);
    if !ok || done.is_err() { let _ = fs::remove_file(&path); }
    done.map(|_| path.display().to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(Saves::default())
        .invoke_handler(tauri::generate_handler![save_start, save_piece, save_end])
        .setup(|app| {
            // a dark computer gets a dark window from the first moment, no white flash
            if let Some(w) = tauri::Manager::get_webview_window(app, "main") {
                if matches!(w.theme(), Ok(tauri::Theme::Dark)) { let _ = w.set_background_color(Some(tauri::window::Color(0x14, 0x10, 0x1f, 255))); }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("unSuno could not open its window");
}

#[cfg(test)]
mod tests {
    use super::safe;
    #[test]
    fn names() {
        assert_eq!(safe("My Song (unSuno).mp3"), "My Song (unSuno).mp3");
        assert_eq!(safe("../../a\\b:c.wav"), "_.._a_b_c.wav");
        assert_eq!(safe("CON.mp3"), "song CON.mp3");
        assert_eq!(safe("évil.exe"), "évil.wav");
        assert_eq!(safe(".mp3"), "song .mp3");
    }
}
