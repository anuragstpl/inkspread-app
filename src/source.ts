// A book's pages for the reader. Image books here; PDFs in pdf.ts.

export interface Source {
  count: number;
  /** Height divided by width, as far as known (1.5 until a page is measured). */
  aspect(i: number): number;
  /** Loads a page far enough to know its shape. */
  measure(i: number): Promise<number>;
  /** An element showing the page, about `widthPx` device pixels wide. */
  draw(i: number, widthPx: number): Promise<HTMLImageElement | HTMLCanvasElement>;
  /** A small picture of the page for the thumbnail strip. */
  thumb(i: number): Promise<string>;
  destroy(): void;
}

const DEFAULT_ASPECT = 1.5;

export function imageSource(urls: string[]): Source {
  const aspects: number[] = [];
  const loading = new Map<number, Promise<number>>();
  const measure = (i: number) => {
    if (aspects[i]) return Promise.resolve(aspects[i]);
    let p = loading.get(i);
    if (!p) {
      p = new Promise<number>((resolve) => {
        const img = new Image();
        img.onload = () => {
          aspects[i] = img.naturalHeight / Math.max(1, img.naturalWidth) || DEFAULT_ASPECT;
          resolve(aspects[i]);
        };
        img.onerror = () => resolve(DEFAULT_ASPECT);
        img.src = urls[i];
      });
      loading.set(i, p);
    }
    return p;
  };
  return {
    count: urls.length,
    aspect: (i) => aspects[i] ?? DEFAULT_ASPECT,
    measure,
    async draw(i) {
      const img = new Image();
      img.decoding = "async";
      img.draggable = false;
      img.alt = `Page ${i + 1}`;
      img.src = urls[i];
      try {
        await img.decode();
        aspects[i] = img.naturalHeight / Math.max(1, img.naturalWidth) || DEFAULT_ASPECT;
      } catch {
        /* a broken page still shows as a blank */
      }
      return img;
    },
    thumb: (i) => Promise.resolve(urls[i]),
    destroy() {},
  };
}

