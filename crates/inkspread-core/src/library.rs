//! The shelf: every imported book, where you are in it, and reading settings.

use crate::names::{series_and_number, title_from_file};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BookFormat {
    /// Pages unpacked as image files (from CBZ, CBR, CB7).
    #[default]
    Images,
    /// A PDF, rendered page by page by the screens.
    Pdf,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub series: String,
    pub number: Option<f32>,
    pub format: BookFormat,
    /// Page file names (images) in reading order; empty for PDFs.
    pub files: Vec<String>,
    pub pages: u32,
    /// The page you are on, from 0.
    pub page: u32,
    pub added_ms: i64,
    /// 0 until first opened.
    pub opened_ms: i64,
    pub finished: bool,
    /// Bytes on disk.
    pub size: u64,
    pub source_name: String,
    /// Size of the file it was imported from, to spot the same file imported twice.
    pub source_size: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// "single", "spread" or "webtoon".
    pub mode: String,
    /// Manga: right to left.
    pub rtl: bool,
    /// "screen" (whole page) or "width".
    pub fit: String,
    /// Library order: "recent", "title" or "added".
    pub sort: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { mode: "single".into(), rtl: false, fit: "screen".into(), sort: "recent".into() }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Library {
    pub books: Vec<Book>,
    pub settings: Settings,
}

impl Book {
    pub fn new(id: &str, source_name: &str, format: BookFormat, files: Vec<String>, now_ms: i64) -> Book {
        let title = title_from_file(source_name);
        let (series, number) = series_and_number(&title);
        Book {
            id: id.into(),
            title,
            series,
            number,
            format,
            pages: files.len() as u32,
            files,
            added_ms: now_ms,
            source_name: source_name.chars().take(200).collect(),
            ..Default::default()
        }
    }

    pub fn rename(&mut self, title: &str) {
        let t: String = title.trim().chars().take(120).collect();
        if t.is_empty() {
            return;
        }
        self.title = t;
        let (series, number) = series_and_number(&self.title);
        self.series = series;
        self.number = number;
    }

    /// Moves the bookmark; reaching the last page marks the book finished.
    pub fn set_page(&mut self, page: u32, now_ms: i64) {
        self.page = if self.pages > 0 { page.min(self.pages - 1) } else { page };
        self.opened_ms = now_ms;
        if self.pages > 0 && self.page + 1 >= self.pages {
            self.finished = true;
        }
    }
}

impl Library {
    pub fn load(path: &Path) -> Library {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(self)?)?;
        std::fs::rename(&tmp, path)
    }

    pub fn book(&self, id: &str) -> Option<&Book> {
        self.books.iter().find(|b| b.id == id)
    }

    pub fn book_mut(&mut self, id: &str) -> Option<&mut Book> {
        self.books.iter_mut().find(|b| b.id == id)
    }

    pub fn remove(&mut self, id: &str) -> Option<Book> {
        let i = self.books.iter().position(|b| b.id == id)?;
        Some(self.books.remove(i))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress() {
        let mut b = Book::new("a", "Saga 001 (2012).cbz", BookFormat::Images, vec!["0001.jpg".into(), "0002.jpg".into(), "0003.jpg".into()], 5);
        assert_eq!(b.title, "Saga 001");
        assert_eq!(b.series, "Saga");
        assert_eq!(b.number, Some(1.0));
        assert_eq!(b.pages, 3);
        b.set_page(1, 10);
        assert!(!b.finished);
        assert_eq!(b.opened_ms, 10);
        b.set_page(99, 11);
        assert_eq!(b.page, 2);
        assert!(b.finished);
        b.rename("  Saga Vol. 2 ");
        assert_eq!((b.series.as_str(), b.number), ("Saga", Some(2.0)));
        b.rename("   ");
        assert_eq!(b.title, "Saga Vol. 2");
    }

    #[test]
    fn save_load() {
        let p = std::env::temp_dir().join(format!("inkspread-lib-{}.json", std::process::id()));
        let mut l = Library::default();
        l.books.push(Book::new("x", "a.cbz", BookFormat::Pdf, vec![], 1));
        l.save(&p).unwrap();
        assert_eq!(Library::load(&p), l);
        assert!(l.clone().remove("x").is_some());
        let _ = std::fs::remove_file(p);
    }
}
