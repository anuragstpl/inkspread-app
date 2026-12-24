// The reader: one page, two-page spreads, or webtoon (one long vertical strip).
// Tap the sides or swipe to turn, tap the middle for the controls, pinch or double-tap
// to zoom. Right-to-left flips the turning direction and the order of spreads.
import { imageSource, type Source } from "./source";

export type Mode = "single" | "spread" | "webtoon";

export interface ReaderBook {
  id: string;
  title: string;
  format: "images" | "pdf";
  files: string[];
  pages: number;
  page: number;
}

export interface ReaderEnv {
  booksDir: string;
  fileSrc(path: string): string;
  mode: Mode;
  rtl: boolean;
  fit: "screen" | "width";
  saveProgress(id: string, page: number): void;
  saveSettings(patch: { mode?: Mode; rtl?: boolean; fit?: "screen" | "width" }): void;
  pdfReady(id: string, pages: number, cover: Uint8Array): Promise<void>;
  atEnd(book: ReaderBook): void;
  more(): void;
  keepAwake(on: boolean): void;
  toast(text: string): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let src: Source | null = null;
let book: ReaderBook | null = null;
let env: ReaderEnv;
let page = 0;
let shown: number[] = [0];
let seq = 0;
let saveTimer = 0;
let open = false;

// zoom state (paged modes)
let scale = 1;
let tx = 0;
let ty = 0;

export function isOpen(): boolean {
  return open;
}

export function currentBook(): ReaderBook | null {
  return book;
}

export function currentPage(): number {
  return page;
}

export async function openReader(b: ReaderBook, e: ReaderEnv): Promise<void> {
  env = e;
  book = { ...b };
  open = true;
  page = Math.max(0, b.page);
  const screen = $("screen-reader");
  screen.hidden = false;
  screen.classList.remove("chrome-off");
  $("r-name").textContent = b.title;
  $("r-page").textContent = "";
  $("zoomer").innerHTML = "";
  $("webtoon").innerHTML = "";
  $("thumbs").innerHTML = "";
  $("r-loading").hidden = false;
  syncControls();
  env.keepAwake(true);
  const dir = `${env.booksDir}/${b.id}`;
  try {
    if (b.format === "pdf") {
      const { pdfSource, pdfCover } = await import("./pdf");
      src = await pdfSource(env.fileSrc(`${dir}/book.pdf`));
      if (book && src.count !== book.pages) {
        book.pages = src.count;
        const cover = await pdfCover(src).catch(() => new Uint8Array());
        void env.pdfReady(b.id, src.count, cover);
      }
    } else {
      src = imageSource(b.files.map((f) => env.fileSrc(`${dir}/${f}`)));
    }
  } catch (err) {
    $("r-loading").hidden = true;
    env.toast("This book could not be opened");
    console.warn(err);
    return;
  }
  if (!open || !src) return;
  page = Math.min(page, src.count - 1);
  $("r-loading").hidden = true;
  await render();
}

export function closeReader(): void {
  if (!open) return;
  open = false;
  flushProgress();
  seq++;
  src?.destroy();
  src = null;
  observer?.disconnect();
  observer = null;
  $("zoomer").innerHTML = "";
  $("webtoon").innerHTML = "";
  $("screen-reader").hidden = true;
  env.keepAwake(false);
  book = null;
}

export function setMode(m: Mode): void {
  env.mode = m;
  env.saveSettings({ mode: m });
  syncControls();
  void render();
}

export function setFit(f: "screen" | "width"): void {
  env.fit = f;
  env.saveSettings({ fit: f });
  void render();
}

export function goTo(p: number): void {
  if (!src) return;
  page = clamp(p, 0, src.count - 1);
  void render(0);
}

function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

function syncControls(): void {
  document.querySelectorAll<HTMLButtonElement>(".modes [data-mode]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === env.mode)));
  $("r-rtl").setAttribute("aria-pressed", String(env.rtl));
  $("scrub").classList.toggle("rtl", env.rtl);
  $("zoomer").classList.toggle("rtl", env.rtl);
}

// ---- Progress ----------------------------------------------------------------------------

function noteProgress(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushProgress, 700);
}

function flushProgress(): void {
  window.clearTimeout(saveTimer);
  if (book && src) {
    const last = shown[shown.length - 1] ?? page;
    const p = env.mode === "webtoon" ? page : Math.max(page, last);
    book.page = p;
    env.saveProgress(book.id, p);
  }
}

// ---- Rendering ----------------------------------------------------------------------------

async function render(dir = 0): Promise<void> {
  if (!src) return;
  const stage = $("stage");
  const web = $("webtoon");
  const zoomer = $("zoomer");
  if (env.mode === "webtoon") {
    zoomer.innerHTML = "";
    zoomer.hidden = true;
    web.hidden = false;
    stage.classList.remove("fit-width");
    buildWebtoon();
  } else {
    observer?.disconnect();
    observer = null;
    web.hidden = true;
    web.innerHTML = "";
    zoomer.hidden = false;
    stage.classList.toggle("fit-width", env.fit === "width");
    await renderPaged(dir);
  }
  updateChrome();
}

async function spreadAt(p: number): Promise<number[]> {
  const s = src!;
  if (p <= 0) return [0];
  const a = await s.measure(p);
  if (a < 1 || p + 1 >= s.count) return [p];
  const b = await s.measure(p + 1);
  if (b < 1) return [p];
  return [p, p + 1];
}

async function prevSpreadStart(p: number): Promise<number> {
  const s = src!;
  const q = p - 1;
  if (q <= 0) return 0;
  if ((await s.measure(q)) < 1) return q;
  const r = q - 1;
  if (r <= 0 || (await s.measure(r)) < 1) return q;
  return r;
}

async function renderPaged(dir: number): Promise<void> {
  const s = src!;
  const my = ++seq;
  const stage = $("stage");
  const zoomer = $("zoomer");
  const pages = env.mode === "spread" ? await spreadAt(page) : [page];
  if (my !== seq) return;
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const aspects = await Promise.all(pages.map((i) => s.measure(i)));
  if (my !== seq) return;
  let h: number;
  const sumInv = aspects.reduce((t, a) => t + 1 / a, 0);
  if (env.fit === "width") h = W / sumInv;
  else h = Math.min(H, W / sumInv);
  const els = await Promise.all(pages.map((i, k) => s.draw(i, Math.min(2600, (h / aspects[k]) * dpr))));
  if (my !== seq) return;
  shown = pages;
  resetZoom();
  zoomer.innerHTML = "";
  els.forEach((el, k) => {
    el.style.width = `${Math.round(h / aspects[k])}px`;
    el.style.height = `${Math.round(h)}px`;
    zoomer.appendChild(el);
  });
  stage.scrollTop = 0;
  zoomer.classList.remove("turn-next", "turn-prev");
  if (dir) {
    void zoomer.offsetWidth;
    zoomer.classList.add((dir > 0) !== env.rtl ? "turn-next" : "turn-prev");
  }
  noteProgress();
  // Get the next pages ready.
  const next = pages[pages.length - 1] + 1;
  for (let i = next; i < Math.min(s.count, next + 2); i++) {
    void s.measure(i).then((a) => (my === seq ? s.draw(i, Math.min(2600, (h / a) * dpr)) : null)).catch(() => {});
  }
}

export async function next(): Promise<void> {
  if (!src || !book) return;
  const last = shown[shown.length - 1] ?? page;
  if (last >= src.count - 1) {
    flushProgress();
    env.atEnd(book);
    return;
  }
  page = env.mode === "spread" ? last + 1 : page + 1;
  await render(1);
}

export async function prev(): Promise<void> {
  if (!src) return;
  if (page <= 0) {
    env.toast("This is the first page");
    return;
  }
  page = env.mode === "spread" ? await prevSpreadStart(page) : page - 1;
  await render(-1);
}

function updateChrome(): void {
  if (!src) return;
  const n = src.count;
  const pages = env.mode === "webtoon" ? [page] : shown;
  const label = pages.length > 1 ? `Pages ${pages[0] + 1}–${pages[pages.length - 1] + 1} of ${n}` : `Page ${page + 1} of ${n}`;
  $("r-page").textContent = label;
  const scrub = $<HTMLInputElement>("scrub");
  scrub.max = String(n);
  scrub.value = String(page + 1);
  scrub.style.setProperty("--fill", `${n > 1 ? (page / (n - 1)) * 100 : 100}%`);
  $("scrub-a").textContent = env.rtl ? String(n) : "1";
  $("scrub-b").textContent = env.rtl ? "1" : String(n);
  renderThumbs();
}

function renderThumbs(): void {
  if (!src) return;
  const s = src;
  const box = $("thumbs");
  const n = s.count;
  const count = Math.min(8, n);
  const start = clamp(page - 3, 0, Math.max(0, n - count));
  const ids = Array.from({ length: count }, (_, k) => start + k);
  if (env.rtl) ids.reverse();
  const current = env.mode === "webtoon" ? [page] : shown;
  box.innerHTML = ids
    .map((i) => `<button data-thumb="${i}" class="${current.includes(i) ? "on" : ""}" aria-label="Page ${i + 1}"><img alt="" /></button>`)
    .join("");
  box.querySelectorAll<HTMLButtonElement>("[data-thumb]").forEach((b) => {
    const i = Number(b.dataset.thumb);
    void s.thumb(i).then((u) => {
      const img = b.querySelector("img");
      if (img) img.src = u;
    });
  });
}

// ---- Webtoon -----------------------------------------------------------------------------

let observer: IntersectionObserver | null = null;
let webDrawn = new Set<number>();

function buildWebtoon(): void {
  const s = src!;
  const web = $("webtoon");
  const W = web.clientWidth || $("stage").clientWidth;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const my = ++seq;
  webDrawn = new Set();
  web.innerHTML = Array.from({ length: s.count }, (_, i) => `<div class="w-page" data-i="${i}" style="height:${Math.round(W * s.aspect(i))}px"></div>`).join("");
  const boxes = Array.from(web.querySelectorAll<HTMLElement>(".w-page"));
  const draw = async (i: number) => {
    if (webDrawn.has(i)) return;
    webDrawn.add(i);
    const el = await s.draw(i, Math.min(2000, W * dpr)).catch(() => null);
    if (!el || my !== seq) return;
    const box = boxes[i];
    const old = box.offsetHeight;
    const nh = Math.round(W * s.aspect(i));
    const above = box.offsetTop + old <= web.scrollTop + 1;
    box.style.height = `${nh}px`;
    if (above) web.scrollTop += nh - old;
    box.innerHTML = "";
    box.appendChild(el);
  };
  const undraw = (i: number) => {
    // Free far-away PDF pages; image pages are cheap to keep.
    if (book?.format !== "pdf" || !webDrawn.has(i)) return;
    webDrawn.delete(i);
    boxes[i].innerHTML = "";
  };
  observer = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        const i = Number((en.target as HTMLElement).dataset.i);
        if (en.isIntersecting) void draw(i);
        else if (Math.abs(i - page) > 6) undraw(i);
      }
    },
    { root: web, rootMargin: "150% 0px" },
  );
  boxes.forEach((b) => observer!.observe(b));
  requestAnimationFrame(() => {
    web.scrollTop = boxes[page]?.offsetTop ?? 0;
  });
}

function webtoonScrolled(): void {
  const web = $("webtoon");
  const y = web.scrollTop + web.clientHeight * 0.3;
  const boxes = web.querySelectorAll<HTMLElement>(".w-page");
  let lo = 0;
  let hi = boxes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (boxes[mid].offsetTop <= y) lo = mid;
    else hi = mid - 1;
  }
  if (lo !== page) {
    page = lo;
    updateChrome();
    noteProgress();
  }
  if (src && web.scrollTop + web.clientHeight >= web.scrollHeight - 4 && page >= src.count - 1 && book && !endShown) {
    endShown = true;
    flushProgress();
    env.atEnd(book);
  }
}
let endShown = false;

// ---- Zoom and gestures ------------------------------------------------------------------------

function applyZoom(): void {
  $("zoomer").style.transform = scale === 1 ? "" : `translate(${tx}px, ${ty}px) scale(${scale})`;
}

function resetZoom(): void {
  scale = 1;
  tx = ty = 0;
  applyZoom();
}

function clampPan(): void {
  const st = $("stage");
  const W = st.clientWidth;
  const H = st.clientHeight;
  tx = clamp(tx, W - W * scale, 0);
  ty = clamp(ty, H - H * scale, 0);
}

function zoomAt(x: number, y: number, s: number): void {
  const cx = (x - tx) / scale;
  const cy = (y - ty) / scale;
  scale = s;
  tx = x - cx * s;
  ty = y - cy * s;
  clampPan();
  applyZoom();
}

function toggleChrome(force?: boolean): void {
  const r = $("screen-reader");
  const off = force ?? !r.classList.contains("chrome-off");
  r.classList.toggle("chrome-off", off);
  if (env.mode !== "webtoon") void render();
}

function wireGestures(): void {
  const stage = $("stage");
  const pts = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0, t: 0 };
  let pinch: { d: number; s: number; mx: number; my: number; tx: number; ty: number } | null = null;
  let moved = false;
  let lastTap = { t: 0, x: 0, y: 0 };
  let tapTimer = 0;
  const rel = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  stage.addEventListener("pointerdown", (e) => {
    if (env.mode === "webtoon") return;
    pts.set(e.pointerId, rel(e));
    if (pts.size === 1) {
      start = { ...rel(e), t: Date.now() };
      moved = false;
    } else if (pts.size === 2 && env.fit !== "width") {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: scale, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, tx, ty };
      moved = true;
    }
  });

  stage.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId) || env.mode === "webtoon") return;
    const prevPt = pts.get(e.pointerId)!;
    const p = rel(e);
    pts.set(e.pointerId, p);
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const s = clamp((pinch.s * d) / Math.max(1, pinch.d), 1, 4);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const cx = (pinch.mx - pinch.tx) / pinch.s;
      const cy = (pinch.my - pinch.ty) / pinch.s;
      scale = s;
      tx = mx - cx * s;
      ty = my - cy * s;
      clampPan();
      applyZoom();
      return;
    }
    if (Math.hypot(p.x - start.x, p.y - start.y) > 10) moved = true;
    if (scale > 1) {
      tx += p.x - prevPt.x;
      ty += p.y - prevPt.y;
      clampPan();
      applyZoom();
    }
  });

  const end = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    const p = rel(e);
    pts.delete(e.pointerId);
    if (pinch) {
      if (pts.size < 2) {
        pinch = null;
        if (scale < 1.05) resetZoom();
      }
      return;
    }
    if (pts.size > 0) return;
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    const W = stage.clientWidth;
    if (scale === 1 && moved && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      const forward = env.rtl ? dx > 0 : dx < 0;
      void (forward ? next() : prev());
      return;
    }
    if (moved || Date.now() - start.t > 400) return;
    // A tap.
    const zone = p.x < W * 0.3 ? "left" : p.x > W * 0.7 ? "right" : "middle";
    if (zone !== "middle" && scale === 1) {
      const forward = (zone === "right") !== env.rtl;
      void (forward ? next() : prev());
      return;
    }
    const now = Date.now();
    if (now - lastTap.t < 280 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
      window.clearTimeout(tapTimer);
      lastTap.t = 0;
      if (env.fit !== "width") {
        if (scale > 1) resetZoom();
        else zoomAt(p.x, p.y, 2.5);
      }
      return;
    }
    lastTap = { t: now, x: p.x, y: p.y };
    tapTimer = window.setTimeout(() => toggleChrome(), 260);
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", (e) => {
    pts.delete(e.pointerId);
    pinch = null;
  });

  const web = $("webtoon");
  let scrolling = false;
  web.addEventListener("scroll", () => {
    scrolling = true;
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        webtoonScrolled();
      });
    }
  });
  web.addEventListener("pointerdown", () => (scrolling = false));
  web.addEventListener("click", () => {
    if (!scrolling) toggleChrome();
  });
}
let rafPending = false;

export function wireReader(): void {
  wireGestures();
  document.querySelectorAll<HTMLButtonElement>(".modes [data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as Mode)));
  $("r-rtl").addEventListener("click", () => {
    env.rtl = !env.rtl;
    env.saveSettings({ rtl: env.rtl });
    syncControls();
    env.toast(env.rtl ? "Right to left (manga)" : "Left to right");
    void render();
  });
  $("r-more").addEventListener("click", () => env.more());
  const scrub = $<HTMLInputElement>("scrub");
  scrub.addEventListener("input", () => {
    if (src) $("r-page").textContent = `Page ${scrub.value} of ${src.count}`;
  });
  scrub.addEventListener("change", () => goTo(Number(scrub.value) - 1));
  $("thumbs").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-thumb]");
    if (b) goTo(Number(b.dataset.thumb));
  });
  window.addEventListener("resize", () => {
    if (open) void render();
  });
  document.addEventListener("keydown", (e) => {
    if (!open) return;
    if (e.key === "ArrowRight") void (env.rtl ? prev() : next());
    if (e.key === "ArrowLeft") void (env.rtl ? next() : prev());
  });
}

export function resetEnd(): void {
  endShown = false;
}
