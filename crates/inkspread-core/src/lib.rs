//! Inkspread's engine.
//!
//! - [`archive`]: recognises comic files (CBZ/ZIP, CBR/RAR, CB7/7z, PDF) by their first
//!   bytes and pulls the pages out of archives, in reading order, with or without a password.
//! - [`names`]: turns file names into titles and series ("Saga 001 (2012) (Digital).cbz" →
//!   "Saga 001", series "Saga", issue 1) and sorts page names naturally (2 before 10).
//! - [`library`]: the shelf of books, reading progress and settings, saved as JSON.
//! - [`cover`]: small JPEG covers for the library grid.

pub mod archive;
pub mod cover;
pub mod library;
pub mod names;

pub use archive::{extract_pages, sniff, Format, ImportError};
pub use library::{Book, BookFormat, Library, Settings};
