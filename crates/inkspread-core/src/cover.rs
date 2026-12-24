//! Library covers: a small JPEG of the first page, so the grid never loads full pages.

use image::codecs::jpeg::JpegEncoder;
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

pub const COVER_WIDTH: u32 = 360;

/// Writes a cover from an image file (any format the pages come in).
pub fn make_cover(page: &Path, out: &Path) -> Result<(), String> {
    let img = image::ImageReader::open(page)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .decode()
        .map_err(|e| format!("Could not read the first page: {e}"))?;
    let (w, h) = (img.width().max(1), img.height().max(1));
    // Double-page spreads as covers: keep the right half (the front of a book).
    let img = if w > h * 5 / 4 { img.crop_imm(w / 2, 0, w - w / 2, h) } else { img };
    let w = img.width().max(1);
    let target_h = ((img.height() as u64 * COVER_WIDTH as u64) / w as u64).max(1) as u32;
    let small = if w > COVER_WIDTH { img.thumbnail(COVER_WIDTH, target_h) } else { img };
    let rgb = small.to_rgb8();
    let f = BufWriter::new(File::create(out).map_err(|e| e.to_string())?);
    JpegEncoder::new_with_quality(f, 82).encode_image(&rgb).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn covers_are_small_jpegs() {
        let d = std::env::temp_dir().join(format!("inkspread-cover-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("p.png");
        image::RgbImage::from_pixel(1200, 1800, image::Rgb([200, 30, 30])).save(&src).unwrap();
        let out = d.join("cover.jpg");
        make_cover(&src, &out).unwrap();
        let c = image::open(&out).unwrap();
        assert_eq!(c.width(), COVER_WIDTH);
        assert_eq!(c.height(), 540);
        // A spread keeps its right half.
        image::RgbImage::from_pixel(2400, 1800, image::Rgb([0, 0, 0])).save(&src).unwrap();
        make_cover(&src, &out).unwrap();
        assert_eq!(image::open(&out).unwrap().height(), 540);
        let _ = std::fs::remove_dir_all(d);
    }
}
