//! Builds a sample library for the browser preview of the screens:
//!   cargo run --example dev_library -- <out books dir> <file> [<file>…]
//! Locked archives use the password "orbit". Prints the library JSON.
use inkspread_core::archive::{extract_pages, sniff, Format};
use inkspread_core::cover::make_cover;
use inkspread_core::{Book, BookFormat, Library};
use std::path::Path;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let out = Path::new(&args[0]);
    let mut lib = Library::default();
    for (i, f) in args[1..].iter().enumerate() {
        let src = Path::new(f);
        let id = format!("dev{i}");
        let dir = out.join(&id);
        std::fs::create_dir_all(&dir).unwrap();
        let name = src.file_name().unwrap().to_string_lossy().into_owned();
        let mut book = if sniff(src) == Format::Pdf {
            std::fs::copy(src, dir.join("book.pdf")).unwrap();
            Book::new(&id, &name, BookFormat::Pdf, vec![], 1_798_000_000_000 - i as i64 * 1000)
        } else {
            let files = extract_pages(src, Some("orbit"), &dir).expect("extract");
            make_cover(&dir.join(&files[0]), &dir.join("cover.jpg")).unwrap();
            Book::new(&id, &name, BookFormat::Images, files, 1_798_000_000_000 - i as i64 * 1000)
        };
        if i == 0 {
            book.set_page(3, 1_798_000_500_000);
            book.finished = false;
        }
        lib.books.push(book);
    }
    println!("{}", serde_json::to_string_pretty(&lib).unwrap());
}
