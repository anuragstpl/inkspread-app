# Inkspread

A comic and manga reader for Android and iOS, for the comics you already have. Import
CBZ, CBR, CB7, ZIP, RAR, 7Z and PDF files (password-locked archives too), and read one page
at a time, in two-page spreads, or as a webtoon strip, left to right or right to left for
manga. Your shelf groups issues into series, remembers your page and shows what's next.
Free, with one banner ad: no subscription, no account.

Built with [Tauri 2](https://tauri.app): a Rust core shared by Android and iOS (archives,
pages, covers, library), and an HTML/TypeScript interface; PDFs are drawn by pdf.js.

## What it fixes

The 1- and 2-star reviews of popular paid comic readers keep coming back to the same
things, so:

- **"Can't open password-protected CBZ/CBR"**: locked ZIP (ZipCrypto and AES), RAR and 7z
  archives ask for the password and open.
- **"Lost access to my Google Drive folder"**: comics are imported into the app, so they
  keep working whatever happens to the storage they came from. Open them straight from any
  file manager with "Open with Inkspread".
- **Slow page turns on big archives**: pages are unpacked once at import, so turning is
  instant even in solid RAR and 7z files.
- **Manga reading order and webtoons**: right-to-left reading and a vertical webtoon mode
  are built in.

## Layout

| Path | What |
| --- | --- |
| `crates/inkspread-core` | Archive reading (ZIP, RAR, 7z), page order, titles and series, covers, library (with tests) |
| `src-tauri` | App commands: importing, progress, covers, settings |
| `plugins/mobilekit` | Native bits: AdMob banner, file picker, "Open with", share sheet, rating prompt (Kotlin + Swift) |
| `src` | Screens: shelf, reader (`reader.ts`), page sources (`source.ts`, `pdf.ts`) |
| `scripts/smoke` | Emulator test and its sample comics (`make_samples.py`) |
| `branding` | Icon and store graphics |

## Build

```
npm ci
npm run tauri android build -- --aab
```

Tests: `cargo test --manifest-path crates/inkspread-core/Cargo.toml`.
Browser preview with sample comics: build `public/dev` with
`cargo run --manifest-path crates/inkspread-core/Cargo.toml --example dev_library -- public/dev/books scripts/smoke/samples/*`
(redirect its output to `public/dev/library.json`), then `npm run dev`.

RAR support uses the unrar library by Alexander Roshal (freeware licence: extraction only).

Privacy policy: [PRIVACY.md](PRIVACY.md).
