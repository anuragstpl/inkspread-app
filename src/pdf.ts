// PDF books, drawn page by page by pdf.js (loaded only when a PDF is opened).
import "./polyfills";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Source } from "./source";

const DEFAULT_ASPECT = 1.5;

// ---- PDF --------------------------------------------------------------------------------

function ensureWorker() {
  if (!pdfjs.GlobalWorkerOptions.workerPort) {
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
  }
}

const base = new URL("pdfjs/", document.baseURI).href;

class CanvasCache {
  private items = new Map<string, Promise<HTMLCanvasElement>>();
  constructor(private max = 8) {}
  get(key: string, make: () => Promise<HTMLCanvasElement>): Promise<HTMLCanvasElement> {
    const hit = this.items.get(key);
    if (hit) {
      this.items.delete(key);
      this.items.set(key, hit);
      return hit;
    }
    const p = make();
    p.catch(() => this.items.delete(key));
    this.items.set(key, p);
    while (this.items.size > this.max) {
      const oldest = this.items.keys().next().value as string;
      const gone = this.items.get(oldest);
      this.items.delete(oldest);
      gone?.then((c) => {
        if (!c.isConnected) c.width = c.height = 0;
      }).catch(() => {});
    }
    return p;
  }
  clear(): void {
    for (const p of this.items.values()) p.then((c) => (c.width = c.height = 0)).catch(() => {});
    this.items.clear();
  }
}

export async function pdfSource(url: string): Promise<Source> {
  ensureWorker();
  const opts = {
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    enableXfa: false,
  };
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await pdfjs.getDocument({ url, ...opts, rangeChunkSize: 1 << 20 }).promise;
  } catch {
    // Some WebViews refuse range requests on app files: read the whole file instead.
    const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
    doc = await pdfjs.getDocument({ data, ...opts }).promise;
  }
  const aspects: number[] = [];
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  aspects[0] = first.height / first.width;
  const cache = new CanvasCache(8);
  const thumbs = new Map<number, Promise<string>>();
  const measure = async (i: number) => {
    if (aspects[i]) return aspects[i];
    const vp = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
    aspects[i] = vp.height / vp.width;
    return aspects[i];
  };
  const render = (i: number, width: number) => {
    const w = Math.max(64, Math.round(width));
    return cache.get(`${i}@${w}`, async () => {
      const page = await doc.getPage(i + 1);
      const vp1 = page.getViewport({ scale: 1 });
      aspects[i] = vp1.height / vp1.width;
      const vp = page.getViewport({ scale: w / vp1.width });
      const c = document.createElement("canvas");
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      await page.render({ canvas: c, viewport: vp, background: "#ffffff" }).promise;
      page.cleanup();
      return c;
    });
  };
  return {
    count: doc.numPages,
    aspect: (i) => aspects[i] ?? aspects[0] ?? DEFAULT_ASPECT,
    measure,
    draw: render,
    thumb(i) {
      let p = thumbs.get(i);
      if (!p) {
        p = (async () => {
          const page = await doc.getPage(i + 1);
          const vp1 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: 120 / vp1.width });
          const c = document.createElement("canvas");
          c.width = Math.round(vp.width);
          c.height = Math.round(vp.height);
          await page.render({ canvas: c, viewport: vp, background: "#ffffff" }).promise;
          page.cleanup();
          const url = c.toDataURL("image/jpeg", 0.7);
          c.width = c.height = 0;
          return url;
        })();
        thumbs.set(i, p);
      }
      return p;
    },
    destroy() {
      cache.clear();
      void doc.loadingTask.destroy();
    },
  };
}

/** A cover JPEG for the library, drawn from the first page of a PDF. */
export async function pdfCover(src: Source): Promise<Uint8Array> {
  const c = (await src.draw(0, 360)) as HTMLCanvasElement;
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("cover"))), "image/jpeg", 0.82));
  return new Uint8Array(await blob.arrayBuffer());
}
