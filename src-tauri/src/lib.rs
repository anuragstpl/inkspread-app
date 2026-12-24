//! Inkspread: the app's commands. Importing unpacks a comic's pages into the book's own
//! folder (`books/<id>/0001.jpg …`, plus `cover.jpg`); PDFs are kept whole as
//! `books/<id>/book.pdf` and rendered by the screens. The library (books, progress,
//! settings) is one JSON file.

use inkspread_core::archive::{extract_pages, sniff, Format, ImportError};
use inkspread_core::cover::make_cover;
use inkspread_core::{Book, BookFormat, Library};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

struct App {
    lib: Mutex<Library>,
    data: PathBuf,
    cache: PathBuf,
}

type Res<T> = Result<T, String>;

impl App {
    fn lib_path(&self) -> PathBuf {
        self.data.join("library.json")
    }
    fn books(&self) -> PathBuf {
        self.data.join("books")
    }
    fn book_dir(&self, id: &str) -> PathBuf {
        self.books().join(id)
    }
    fn import_dir(&self) -> PathBuf {
        self.cache.join("import")
    }
    fn save(&self, l: &Library) -> Res<()> {
        l.save(&self.lib_path()).map_err(|e| format!("Could not save the library: {e}"))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    library: Library,
    /// Folder holding every book's folder (`<booksDir>/<id>/…`).
    books_dir: String,
}

fn view(state: &App, l: &Library) -> View {
    View { library: l.clone(), books_dir: state.books().to_string_lossy().into_owned() }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn new_id() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    format!("b{:x}{:x}", now_ms(), n)
}

fn safe_id(id: &str) -> Res<&str> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(id)
    } else {
        Err("bad id".into())
    }
}

fn dir_size(p: &Path) -> u64 {
    std::fs::read_dir(p)
        .map(|rd| rd.filter_map(|e| e.ok()).filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum())
        .unwrap_or(0)
}

/// Files to import must sit in the app's own import folder (the native picker copies them
/// there), so a command can never be pointed at other files.
fn checked_import(state: &App, path: &str) -> Res<PathBuf> {
    let dir = state.import_dir().canonicalize().map_err(|_| "Nothing to import".to_string())?;
    let p = Path::new(path).canonicalize().map_err(|_| "That file is gone; pick it again".to_string())?;
    if p.starts_with(&dir) && p.is_file() {
        Ok(p)
    } else {
        Err("That file can't be imported".into())
    }
}

#[tauri::command]
fn library(state: State<App>) -> View {
    let l = state.lib.lock().unwrap();
    view(&state, &l)
}

/// The folder the native file picker copies chosen files into.
#[tauri::command]
fn import_dir(state: State<App>) -> Res<String> {
    let d = state.import_dir();
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Imported {
    book: Book,
    view: View,
    /// The same file was already in the library: nothing new was added.
    duplicate: bool,
}

/// Imports one picked file. Errors "password" / "wrong-password" mean: ask for the
/// password and call again (the picked file is kept until it imports or is dropped).
#[tauri::command]
async fn import_file(app: AppHandle, path: String, name: String, password: Option<String>) -> Res<Imported> {
    tauri::async_runtime::spawn_blocking(move || import_blocking(&app, &path, &name, password.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

fn import_blocking(app: &AppHandle, path: &str, name: &str, password: Option<&str>) -> Res<Imported> {
    let state = app.state::<App>();
    let src = checked_import(&state, path)?;
    let source_size = std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
    let name = if name.trim().is_empty() { src.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default() } else { name.to_string() };

    {
        let l = state.lib.lock().unwrap();
        if let Some(b) = l.books.iter().find(|b| b.source_name == name && b.source_size == source_size && source_size > 0) {
            let _ = std::fs::remove_file(&src);
            return Ok(Imported { book: b.clone(), view: view(&state, &l), duplicate: true });
        }
    }

    let id = new_id();
    let dir = state.book_dir(&id);
    let format = sniff(&src);
    let result: Result<Book, ImportError> = (|| {
        std::fs::create_dir_all(&dir)?;
        match format {
            Format::Pdf => {
                let dest = dir.join("book.pdf");
                if std::fs::rename(&src, &dest).is_err() {
                    std::fs::copy(&src, &dest)?;
                }
                Ok(Book::new(&id, &name, BookFormat::Pdf, Vec::new(), now_ms()))
            }
            _ => {
                let files = extract_pages(&src, password, &dir)?;
                // A cover that fails (an odd image format) just leaves the grid tile plain.
                let _ = make_cover(&dir.join(&files[0]), &dir.join("cover.jpg"));
                Ok(Book::new(&id, &name, BookFormat::Images, files, now_ms()))
            }
        }
    })();

    match result {
        Ok(mut book) => {
            let _ = std::fs::remove_file(&src);
            book.size = dir_size(&dir);
            book.source_size = source_size;
            let mut l = state.lib.lock().unwrap();
            l.books.push(book.clone());
            state.save(&l)?;
            Ok(Imported { book, view: view(&state, &l), duplicate: false })
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            if !matches!(e, ImportError::NeedPassword | ImportError::WrongPassword) {
                let _ = std::fs::remove_file(&src);
            }
            Err(e.to_string())
        }
    }
}

/// Drops a picked file that will not be imported (password prompt cancelled).
#[tauri::command]
fn discard_import(state: State<App>, path: String) {
    if let Ok(p) = checked_import(&state, &path) {
        let _ = std::fs::remove_file(p);
    }
}

/// Saves bytes sent by the page into the import folder (used where no native picker
/// exists: desktop and the browser preview). Header `x-name`: the file's name.
#[tauri::command]
fn import_bytes(state: State<App>, request: Request<'_>) -> Res<String> {
    use base64::Engine;
    let bytes: Vec<u8> = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(v) => match v.get("base64").and_then(|s| s.as_str()) {
            Some(s) => base64::engine::general_purpose::STANDARD.decode(s).map_err(|e| e.to_string())?,
            None => return Err("expected the file".into()),
        },
    };
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("comic");
    let clean: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || " ._-#()".contains(*c)).take(100).collect();
    let dir = state.import_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}-{}", now_ms(), if clean.is_empty() { "comic".into() } else { clean }));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

fn change(state: &State<App>, f: impl FnOnce(&mut Library) -> Res<()>) -> Res<View> {
    let mut l = state.lib.lock().unwrap();
    f(&mut l)?;
    state.save(&l)?;
    Ok(view(state, &l))
}

#[tauri::command]
fn set_progress(state: State<App>, id: String, page: u32) -> Res<()> {
    let mut l = state.lib.lock().unwrap();
    let b = l.book_mut(&id).ok_or("That book is gone")?;
    b.set_page(page, now_ms());
    state.save(&l)
}

#[tauri::command]
fn set_finished(state: State<App>, id: String, finished: bool) -> Res<View> {
    change(&state, |l| {
        let b = l.book_mut(&id).ok_or("That book is gone")?;
        b.finished = finished;
        if !finished {
            b.page = 0;
            b.opened_ms = 0;
        } else if b.pages > 0 {
            b.page = b.pages - 1;
        }
        Ok(())
    })
}

#[tauri::command]
fn rename_book(state: State<App>, id: String, title: String) -> Res<View> {
    change(&state, |l| {
        l.book_mut(&id).ok_or("That book is gone")?.rename(&title);
        Ok(())
    })
}

#[tauri::command]
fn delete_book(state: State<App>, id: String) -> Res<View> {
    let id = safe_id(&id)?.to_string();
    let v = change(&state, |l| {
        l.remove(&id);
        Ok(())
    })?;
    let _ = std::fs::remove_dir_all(state.book_dir(&id));
    Ok(v)
}

/// The screens opened a PDF for the first time and counted its pages.
#[tauri::command]
fn pdf_ready(state: State<App>, id: String, pages: u32) -> Res<View> {
    change(&state, |l| {
        let b = l.book_mut(&id).ok_or("That book is gone")?;
        b.pages = pages;
        Ok(())
    })
}

/// A cover drawn by the screens (for PDFs). Body: JPEG bytes. Header `x-id`.
#[tauri::command]
fn save_cover(state: State<App>, request: Request<'_>) -> Res<()> {
    use base64::Engine;
    let id = request.headers().get("x-id").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let id = safe_id(&id)?;
    let bytes: Vec<u8> = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(v) => base64::engine::general_purpose::STANDARD
            .decode(v.get("base64").and_then(|s| s.as_str()).unwrap_or(""))
            .map_err(|e| e.to_string())?,
    };
    let dir = state.book_dir(id);
    if !dir.is_dir() {
        return Err("That book is gone".into());
    }
    std::fs::write(dir.join("cover.jpg"), bytes).map_err(|e| e.to_string())
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct SettingsPatch {
    mode: Option<String>,
    rtl: Option<bool>,
    fit: Option<String>,
    sort: Option<String>,
}

#[tauri::command]
fn set_settings(state: State<App>, patch: SettingsPatch) -> Res<View> {
    change(&state, |l| {
        let s = &mut l.settings;
        if let Some(m) = patch.mode.filter(|m| ["single", "spread", "webtoon"].contains(&m.as_str())) {
            s.mode = m;
        }
        if let Some(r) = patch.rtl {
            s.rtl = r;
        }
        if let Some(f) = patch.fit.filter(|f| ["screen", "width"].contains(&f.as_str())) {
            s.fit = f;
        }
        if let Some(o) = patch.sort.filter(|o| ["recent", "title", "added"].contains(&o.as_str())) {
            s.sort = o;
        }
        Ok(())
    })
}

fn app_dirs(app: &tauri::App) -> (PathBuf, PathBuf) {
    let p = app.path();
    let data = p.app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("inkspread"));
    let cache = p.app_cache_dir().unwrap_or_else(|_| data.join("cache"));
    (data, cache)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_mobilekit::init())
        .setup(|app| {
            let (data, cache) = app_dirs(app);
            let _ = std::fs::create_dir_all(data.join("books"));
            let _ = std::fs::create_dir_all(cache.join("import"));
            let mut lib = Library::load(&data.join("library.json"));
            // Drop books whose folder vanished (cleared storage, interrupted import).
            lib.books.retain(|b| data.join("books").join(&b.id).is_dir());
            app.manage(App { lib: Mutex::new(lib), data, cache });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library,
            import_dir,
            import_file,
            discard_import,
            import_bytes,
            set_progress,
            set_finished,
            rename_book,
            delete_book,
            pdf_ready,
            save_cover,
            set_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Inkspread");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(safe_id(&new_id()).is_ok());
        assert_ne!(new_id(), new_id());
        assert!(safe_id("../x").is_err());
    }
}
