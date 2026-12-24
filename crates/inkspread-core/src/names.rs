//! File names → titles, series and issue numbers; natural ordering of page names.

use std::cmp::Ordering;

const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];

/// Is this archive entry a page? Images only, and none of the junk archivers leave behind
/// (macOS resource forks, hidden files, thumbnail databases).
pub fn is_page(entry: &str) -> bool {
    let entry = entry.replace('\\', "/");
    if entry.split('/').any(|part| part == "__MACOSX" || part.starts_with('.')) {
        return false;
    }
    let file = entry.rsplit('/').next().unwrap_or("");
    let lower = file.to_ascii_lowercase();
    if lower == "thumbs.db" {
        return false;
    }
    ext(&lower).map(|e| IMAGE_EXT.contains(&e)).unwrap_or(false)
}

pub fn ext(name: &str) -> Option<&str> {
    let file = name.rsplit('/').next().unwrap_or(name);
    let (stem, e) = file.rsplit_once('.')?;
    if stem.is_empty() || e.is_empty() || e.len() > 5 {
        None
    } else {
        Some(e)
    }
}

/// Natural order: case-insensitive, with runs of digits compared as numbers, so
/// "page2.jpg" < "page10.jpg" and "ch1/02.png" < "ch2/01.png".
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let (mut x, mut y) = (a.as_bytes(), b.as_bytes());
    loop {
        match (x.first(), y.first()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(c), Some(d)) if c.is_ascii_digit() && d.is_ascii_digit() => {
                let n = x.iter().take_while(|c| c.is_ascii_digit()).count();
                let m = y.iter().take_while(|c| c.is_ascii_digit()).count();
                let (na, nb) = (trim_zeros(&x[..n]), trim_zeros(&y[..m]));
                let o = na.len().cmp(&nb.len()).then_with(|| na.cmp(nb));
                if o != Ordering::Equal {
                    return o;
                }
                x = &x[n..];
                y = &y[m..];
            }
            (Some(c), Some(d)) => {
                if c != d {
                    return c.cmp(d);
                }
                x = &x[1..];
                y = &y[1..];
            }
        }
    }
}

fn trim_zeros(d: &[u8]) -> &[u8] {
    let i = d.iter().position(|&c| c != b'0').unwrap_or(d.len().saturating_sub(1));
    &d[i..]
}

/// A readable title from a file name: no extension, underscores as spaces, and trailing
/// release tags in brackets or parentheses removed.
pub fn title_from_file(file: &str) -> String {
    let file = file.rsplit(['/', '\\']).next().unwrap_or(file);
    let stem = match file.rsplit_once('.') {
        Some((s, e)) if e.len() <= 4 && !s.is_empty() => s,
        _ => file,
    };
    let mut s: String = stem.replace('_', " ");
    // Remove (…) and […] groups, but keep the name if that would leave nothing.
    let mut out = String::new();
    let mut depth = 0i32;
    for ch in s.chars() {
        match ch {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1).max(0),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    s = if out.trim().is_empty() { s.replace(['(', ')', '[', ']', '{', '}'], " ") } else { out };
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s = s.trim_matches(|c: char| c == '-' || c == '.' || c.is_whitespace()).to_string();
    if s.is_empty() {
        "Untitled".into()
    } else {
        s.chars().take(120).collect()
    }
}

/// Splits "Signal Drift #7" into ("Signal Drift", Some(7.0)); "One Piece v01" into
/// ("One Piece", Some(1.0)); "Saga 054" into ("Saga", Some(54.0)). Titles without a trailing
/// number are their own series.
pub fn series_and_number(title: &str) -> (String, Option<f32>) {
    let words: Vec<&str> = title.split_whitespace().collect();
    if words.len() < 2 {
        return (title.to_string(), None);
    }
    let last = words[words.len() - 1];
    let markers = ["#", "v", "vol", "vol.", "volume", "ch", "ch.", "chapter", "c", "issue", "no", "no.", "t", "tome", "part"];
    // "Vol. 3" / "Issue 4": marker word then number
    if words.len() >= 3 {
        let prev = words[words.len() - 2].to_lowercase();
        if markers.contains(&prev.as_str()) {
            if let Some(n) = number(last) {
                return (join_series(&words[..words.len() - 2]), Some(n));
            }
        }
    }
    let lower = last.to_lowercase();
    for m in ["#", "vol.", "vol", "v", "ch.", "ch", "c", "t"] {
        if let Some(rest) = lower.strip_prefix(m) {
            if let Some(n) = number(rest) {
                return (join_series(&words[..words.len() - 1]), Some(n));
            }
        }
    }
    if let Some(n) = number(last) {
        // A plain year at the end is part of the name, not an issue number.
        let year = last.len() == 4 && (1900.0..=2100.0).contains(&n);
        if !year {
            return (join_series(&words[..words.len() - 1]), Some(n));
        }
    }
    (title.to_string(), None)
}

fn join_series(words: &[&str]) -> String {
    let s = words.join(" ");
    let s = s.trim_end_matches(|c: char| c == '-' || c == ',' || c == ':' || c.is_whitespace());
    if s.is_empty() {
        words.join(" ")
    } else {
        s.to_string()
    }
}

fn number(s: &str) -> Option<f32> {
    let s = s.trim_start_matches('#');
    if s.is_empty() || !s.chars().all(|c| c.is_ascii_digit() || c == '.') || !s.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages() {
        assert!(is_page("Saga 001/01.jpg"));
        assert!(is_page("P03.PNG"));
        assert!(is_page("x/y/z.webp"));
        assert!(!is_page("__MACOSX/._01.jpg"));
        assert!(!is_page(".hidden.jpg"));
        assert!(!is_page("ComicInfo.xml"));
        assert!(!is_page("folder/"));
        assert!(!is_page("Thumbs.db"));
    }

    #[test]
    fn natural() {
        let mut v = vec!["page10.jpg", "page2.jpg", "Page1.jpg", "page02b.jpg", "ch2/01.png", "ch10/01.png", "ch1/02.png"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(v, ["ch1/02.png", "ch2/01.png", "ch10/01.png", "Page1.jpg", "page2.jpg", "page02b.jpg", "page10.jpg"]);
        assert_eq!(natural_cmp("007.jpg", "7.jpg"), Ordering::Equal);
    }

    #[test]
    fn titles() {
        assert_eq!(title_from_file("Saga 001 (2012) (Digital) (Group).cbz"), "Saga 001");
        assert_eq!(title_from_file("/sdcard/Download/One_Piece_v01.cbr"), "One Piece v01");
        assert_eq!(title_from_file("[Group] Title.cb7"), "Title");
        assert_eq!(title_from_file("(2019).cbz"), "2019");
        assert_eq!(title_from_file("Signal Drift #7.pdf"), "Signal Drift #7");
    }

    #[test]
    fn series() {
        assert_eq!(series_and_number("Signal Drift #7"), ("Signal Drift".into(), Some(7.0)));
        assert_eq!(series_and_number("One Piece v01"), ("One Piece".into(), Some(1.0)));
        assert_eq!(series_and_number("Saga 054"), ("Saga".into(), Some(54.0)));
        assert_eq!(series_and_number("Akira Vol. 3"), ("Akira".into(), Some(3.0)));
        assert_eq!(series_and_number("Berserk - Chapter 12.5"), ("Berserk".into(), Some(12.5)));
        assert_eq!(series_and_number("Moth & Lantern"), ("Moth & Lantern".into(), None));
        assert_eq!(series_and_number("Blade Runner 2019"), ("Blade Runner 2019".into(), None));
        assert_eq!(series_and_number("Watchmen"), ("Watchmen".into(), None));
    }
}
