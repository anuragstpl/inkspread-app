//! Comic files: recognising them and pulling the pages out.
//!
//! Every archive is unpacked once, at import, into the book's own folder as
//! `0001.jpg`, `0002.png`, … in reading order. The reader then only ever opens plain image
//! files, so page turns are instant whatever the archive format (RAR and 7z archives are
//! often "solid", where reaching page 80 means decompressing pages 1 to 79 first).

use crate::names::{ext, is_page, natural_cmp};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Zip,
    Rar,
    SevenZ,
    Pdf,
    Unknown,
}

/// Recognises a file by its first bytes (file names and extensions often lie: plenty of
/// ".cbr" files are really ZIP archives).
pub fn sniff(path: &Path) -> Format {
    let mut head = [0u8; 8];
    let n = File::open(path).and_then(|mut f| f.read(&mut head)).unwrap_or(0);
    let h = &head[..n];
    if h.starts_with(b"PK\x03\x04") || h.starts_with(b"PK\x05\x06") || h.starts_with(b"PK\x07\x08") {
        Format::Zip
    } else if h.starts_with(b"Rar!\x1a\x07") {
        Format::Rar
    } else if h.starts_with(&[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) {
        Format::SevenZ
    } else if h.starts_with(b"%PDF") {
        Format::Pdf
    } else {
        Format::Unknown
    }
}

#[derive(Debug, PartialEq)]
pub enum ImportError {
    /// The archive is encrypted and no password was given.
    NeedPassword,
    /// The password given does not open it.
    WrongPassword,
    /// The archive holds no images.
    NoPages,
    /// Not a comic archive this app can open.
    Unsupported,
    Io(String),
}

impl std::fmt::Display for ImportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ImportError::NeedPassword => write!(f, "password"),
            ImportError::WrongPassword => write!(f, "wrong-password"),
            ImportError::NoPages => write!(f, "There are no pages (images) in this file"),
            ImportError::Unsupported => write!(f, "This isn't a comic file Inkspread can open (CBZ, CBR, CB7, ZIP, RAR, 7Z or PDF)"),
            ImportError::Io(e) => write!(f, "{e}"),
        }
    }
}

impl From<io::Error> for ImportError {
    fn from(e: io::Error) -> Self {
        ImportError::Io(e.to_string())
    }
}

/// Collects pages into `dest` as they come out of the archive, then numbers them in
/// natural order of their names inside the archive.
struct Pages<'a> {
    dest: &'a Path,
    found: Vec<(String, PathBuf, String)>,
}

impl<'a> Pages<'a> {
    fn new(dest: &'a Path) -> io::Result<Self> {
        fs::create_dir_all(dest)?;
        Ok(Pages { dest, found: Vec::new() })
    }

    fn add(&mut self, name: &str, mut data: impl Read) -> io::Result<()> {
        let e = ext(name).unwrap_or("jpg").to_ascii_lowercase();
        let e = if e == "jpeg" { "jpg".to_string() } else { e };
        let tmp = self.dest.join(format!("tmp-{}.{e}", self.found.len()));
        let mut f = File::create(&tmp)?;
        let n = io::copy(&mut data, &mut f)?;
        f.flush()?;
        if n == 0 {
            let _ = fs::remove_file(&tmp);
            return Ok(());
        }
        self.found.push((name.to_string(), tmp, e));
        Ok(())
    }

    fn finish(mut self) -> Result<Vec<String>, ImportError> {
        if self.found.is_empty() {
            return Err(ImportError::NoPages);
        }
        self.found.sort_by(|a, b| natural_cmp(&a.0, &b.0));
        let mut out = Vec::with_capacity(self.found.len());
        for (i, (_, tmp, e)) in self.found.iter().enumerate() {
            let name = format!("{:04}.{e}", i + 1);
            fs::rename(tmp, self.dest.join(&name))?;
            out.push(name);
        }
        Ok(out)
    }

    fn abandon(self) {
        for (_, tmp, _) in self.found {
            let _ = fs::remove_file(tmp);
        }
    }
}

/// Unpacks the pages of a CBZ/CBR/CB7 (or plain ZIP/RAR/7z) into `dest`, returning the
/// page file names in reading order. PDFs are not unpacked (the screens render them).
pub fn extract_pages(src: &Path, password: Option<&str>, dest: &Path) -> Result<Vec<String>, ImportError> {
    let password = password.filter(|p| !p.is_empty());
    let mut pages = Pages::new(dest)?;
    let r = match sniff(src) {
        Format::Zip => zip_pages(src, password, &mut pages),
        Format::Rar => rar_pages(src, password, &mut pages),
        Format::SevenZ => seven_pages(src, password, &mut pages),
        Format::Pdf | Format::Unknown => Err(ImportError::Unsupported),
    };
    match r {
        Ok(()) => pages.finish(),
        Err(e) => {
            pages.abandon();
            Err(e)
        }
    }
}

fn zip_pages(src: &Path, password: Option<&str>, pages: &mut Pages) -> Result<(), ImportError> {
    use zip::result::ZipError;
    let mut z = zip::ZipArchive::new(File::open(src)?).map_err(|e| ImportError::Io(format!("Damaged ZIP file: {e}")))?;
    for i in 0..z.len() {
        let (name, encrypted, dir) = {
            let f = z.by_index_raw(i).map_err(|e| ImportError::Io(e.to_string()))?;
            (f.name().to_string(), f.encrypted(), f.is_dir())
        };
        if dir || !is_page(&name) {
            continue;
        }
        let file = if encrypted {
            let Some(pw) = password else { return Err(ImportError::NeedPassword) };
            match z.by_index_decrypt(i, pw.as_bytes()) {
                Ok(f) => f,
                Err(ZipError::InvalidPassword) => return Err(ImportError::WrongPassword),
                Err(e) => return Err(ImportError::Io(e.to_string())),
            }
        } else {
            z.by_index(i).map_err(|e| ImportError::Io(e.to_string()))?
        };
        match pages.add(&name, file) {
            Ok(()) => {}
            // ZipCrypto's password check is only 1 byte: a wrong password can pass it and
            // then fail the checksum while reading.
            Err(e) if encrypted && e.kind() == io::ErrorKind::InvalidData => return Err(ImportError::WrongPassword),
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

fn rar_error(e: unrar::error::UnrarError) -> ImportError {
    use unrar::error::Code;
    match e.code {
        Code::MissingPassword => ImportError::NeedPassword,
        Code::BadPassword => ImportError::WrongPassword,
        // A wrong password on an archive with encrypted file data shows up as bad data.
        Code::BadData => ImportError::WrongPassword,
        _ => ImportError::Io(format!("Damaged RAR file: {e}")),
    }
}

fn rar_pages(src: &Path, password: Option<&str>, pages: &mut Pages) -> Result<(), ImportError> {
    let archive = match password {
        Some(pw) => unrar::Archive::with_password(src, pw),
        None => unrar::Archive::new(src),
    };
    let mut cursor = archive.open_for_processing().map_err(rar_error)?;
    let mut saw_encrypted = false;
    while let Some(header) = cursor.read_header().map_err(rar_error)? {
        let entry = header.entry();
        let name = entry.filename.to_string_lossy().replace('\\', "/");
        if entry.is_file() && is_page(&name) {
            if entry.is_encrypted() {
                saw_encrypted = true;
                if password.is_none() {
                    return Err(ImportError::NeedPassword);
                }
            }
            let (data, next) = header.read().map_err(rar_error)?;
            pages.add(&name, data.as_slice())?;
            cursor = next;
        } else {
            cursor = header.skip().map_err(rar_error)?;
        }
    }
    let _ = saw_encrypted;
    Ok(())
}

fn seven_pages(src: &Path, password: Option<&str>, pages: &mut Pages) -> Result<(), ImportError> {
    use sevenz_rust2::{ArchiveReader, Error, Password};
    let pw = password.map(Password::new).unwrap_or_else(Password::empty);
    let map = |e: Error| match e {
        Error::PasswordRequired => {
            if password.is_some() {
                ImportError::WrongPassword
            } else {
                ImportError::NeedPassword
            }
        }
        Error::MaybeBadPassword(_) => {
            if password.is_some() {
                ImportError::WrongPassword
            } else {
                ImportError::NeedPassword
            }
        }
        e => ImportError::Io(format!("Damaged 7z file: {e}")),
    };
    let mut reader = ArchiveReader::open(src, pw).map_err(map)?;
    let mut failed: Option<io::Error> = None;
    reader
        .for_each_entries(|entry, data| {
            let name = entry.name().replace('\\', "/");
            if !entry.is_directory() && is_page(&name) {
                if let Err(e) = pages.add(&name, data) {
                    failed = Some(e);
                    return Ok(false);
                }
            } else {
                // Solid archives decode in order: read past what we don't keep.
                io::copy(data, &mut io::sink()).map_err(Error::from)?;
            }
            Ok(true)
        })
        .map_err(map)?;
    if let Some(e) = failed {
        return Err(if password.is_some() && e.kind() == io::ErrorKind::InvalidData { ImportError::WrongPassword } else { e.into() });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkspread-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn png(n: u8) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(8, 12, image::Rgb([n, 10, 200]));
        let mut out = Vec::new();
        image::DynamicImage::ImageRgb8(img).write_to(&mut io::Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }

    fn make_zip(path: &Path, password: Option<&str>) {
        use zip::write::SimpleFileOptions;
        let mut z = zip::ZipWriter::new(File::create(path).unwrap());
        let mut opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        if let Some(pw) = password {
            opts = opts.with_aes_encryption(zip::AesMode::Aes256, pw);
        }
        for (name, n) in [("Issue/page10.png", 10u8), ("Issue/page2.png", 2), ("Issue/page1.png", 1), ("__MACOSX/._page1.png", 0)] {
            z.start_file(name, opts).unwrap();
            z.write_all(&png(n)).unwrap();
        }
        z.start_file("ComicInfo.xml", opts).unwrap();
        z.write_all(b"<ComicInfo/>").unwrap();
        z.finish().unwrap();
    }

    fn first_red(path: &Path) -> u8 {
        image::open(path).unwrap().to_rgb8().get_pixel(0, 0)[0]
    }

    #[test]
    fn zip_in_natural_order() {
        let d = tmp("zip");
        let src = d.join("comic.cbz");
        make_zip(&src, None);
        assert_eq!(sniff(&src), Format::Zip);
        let out = d.join("pages");
        let pages = extract_pages(&src, None, &out).unwrap();
        assert_eq!(pages, ["0001.png", "0002.png", "0003.png"]);
        assert_eq!(first_red(&out.join("0001.png")), 1);
        assert_eq!(first_red(&out.join("0002.png")), 2);
        assert_eq!(first_red(&out.join("0003.png")), 10);
        assert!(fs::read_dir(&out).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().starts_with("tmp-")));
    }

    #[test]
    fn zip_with_password() {
        let d = tmp("zippw");
        let src = d.join("locked.cbz");
        make_zip(&src, Some("panel"));
        let out = d.join("pages");
        assert_eq!(extract_pages(&src, None, &out), Err(ImportError::NeedPassword));
        assert_eq!(extract_pages(&src, Some("nope"), &out), Err(ImportError::WrongPassword));
        assert_eq!(extract_pages(&src, Some("panel"), &out).unwrap().len(), 3);
    }

    #[test]
    fn seven_zip() {
        let d = tmp("7z");
        let src = d.join("comic.cb7");
        {
            let mut w = sevenz_rust2::ArchiveWriter::create(&src).unwrap();
            for (name, n) in [("b/02.png", 2u8), ("b/01.png", 1), ("notes.txt", 0)] {
                let data = if name.ends_with(".png") { png(n) } else { b"hi".to_vec() };
                w.push_archive_entry(sevenz_rust2::ArchiveEntry::new_file(name), Some(io::Cursor::new(data))).unwrap();
            }
            w.finish().unwrap();
        }
        assert_eq!(sniff(&src), Format::SevenZ);
        let out = d.join("pages");
        let pages = extract_pages(&src, None, &out).unwrap();
        assert_eq!(pages.len(), 2);
        assert_eq!(first_red(&out.join("0001.png")), 1);
    }

    #[test]
    fn rar_archives_open() {
        // The unrar crate's own test archives hold text files, not pages: they show that
        // RAR files open and passwords are told apart correctly.
        let data = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data");
        let d = tmp("rar");
        let out = d.join("pages");
        assert_eq!(sniff(&data.join("solid.rar")), Format::Rar);
        assert_eq!(extract_pages(&data.join("solid.rar"), None, &out), Err(ImportError::NoPages));
        // Header-encrypted: even the file list needs the password.
        assert_eq!(extract_pages(&data.join("comment-hpw-password.rar"), None, &out), Err(ImportError::NeedPassword));
        assert!(matches!(
            extract_pages(&data.join("comment-hpw-password.rar"), Some("wrong"), &out),
            Err(ImportError::WrongPassword)
        ));
        assert_eq!(extract_pages(&data.join("comment-hpw-password.rar"), Some("password"), &out), Err(ImportError::NoPages));
    }

    #[test]
    fn junk_is_refused() {
        let d = tmp("junk");
        let src = d.join("x.cbz");
        fs::write(&src, b"hello").unwrap();
        assert_eq!(extract_pages(&src, None, &d.join("p")), Err(ImportError::Unsupported));
        fs::write(&src, b"%PDF-1.4").unwrap();
        assert_eq!(sniff(&src), Format::Pdf);
    }
}
