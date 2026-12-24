// Copies the pdf.js data files the reader needs (font data, character maps and the wasm
// image decoders for scanned comics) into public/pdfjs, where Vite serves them.
import { cpSync, mkdirSync, readdirSync } from "node:fs";

const src = "node_modules/pdfjs-dist";
const dest = "public/pdfjs";
mkdirSync(dest, { recursive: true });
cpSync(`${src}/standard_fonts`, `${dest}/standard_fonts`, { recursive: true });
cpSync(`${src}/cmaps`, `${dest}/cmaps`, { recursive: true });
cpSync(`${src}/iccs`, `${dest}/iccs`, { recursive: true });
mkdirSync(`${dest}/wasm`, { recursive: true });
for (const f of readdirSync(`${src}/wasm`)) {
  if (/^(jbig2|openjpeg|qcms)/.test(f) || f.startsWith("LICENSE")) cpSync(`${src}/wasm/${f}`, `${dest}/wasm/${f}`);
}
