import "@fontsource/archivo/700.css";
import "@fontsource/archivo/800.css";
import "@fontsource/archivo/900.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./styles.css";
import { BANNER_AD_UNIT } from "./ads";
import { call, callRaw, fileSrc, inApp, kit, onKit, onMobile, platform, setBars, setupChrome } from "./native";
import { closeReader, currentBook, currentPage, goTo, isOpen, openReader, resetEnd, setFit, wireReader, type Mode, type ReaderBook } from "./reader";
import { askIfDue, noteGoodMoment } from "./review";

// ---- Types (mirror the Rust side) ------------------------------------------------------

interface Book {
  id: string;
  title: string;
  series: string;
  number: number | null;
  format: "images" | "pdf";
  files: string[];
  pages: number;
  page: number;
  addedMs: number;
  openedMs: number;
  finished: boolean;
  size: number;
  sourceName: string;
}
interface Settings {
  mode: Mode;
  rtl: boolean;
  fit: "screen" | "width";
  sort: "recent" | "title" | "added";
}
interface Library {
  books: Book[];
  settings: Settings;
}
interface View {
  library: Library;
  booksDir: string;
}
interface Picked {
  path: string;
  name: string;
  size: number;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let view: View = { library: { books: [], settings: { mode: "single", rtl: false, fit: "screen", sort: "recent" } }, booksDir: "" };
let filter: "all" | "series" | "reading" | "unread" = "all";
let series: string | null = null;
let query = "";
let coverBust = Date.now();

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function toast(text: string, ms = 2600): void {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  window.clearTimeout((t as unknown as { _t: number })._t);
  (t as unknown as { _t: number })._t = window.setTimeout(() => (t.hidden = true), ms);
}

function working(text: string | null): void {
  $("working").hidden = text === null;
  if (text !== null) $("working-text").textContent = text;
}

function setView(v: View): void {
  view = v;
  renderLibrary();
}

async function run(cmd: string, args: Record<string, unknown> = {}): Promise<boolean> {
  try {
    setView(await call<View>(cmd, args));
    return true;
  } catch (e) {
    if (inApp) toast(String(e));
    return false;
  }
}

// ---- Library ----------------------------------------------------------------------------

function progress(b: Book): number {
  if (b.finished) return 100;
  if (!b.openedMs || !b.pages) return 0;
  return Math.round(((b.page + 1) / b.pages) * 100);
}

function coverUrl(b: Book): string {
  return fileSrc(`${view.booksDir}/${b.id}/cover.jpg`) + `?v=${coverBust}`;
}

const TINTS = ["#2d4bff", "#ff5a8a", "#0f7c74", "#17140f", "#c2410c", "#6d28d9"];
function tint(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

function coverHtml(b: Book, extra = ""): string {
  const ph = `<div class="ph" style="background-color:${tint(b.id)}">${esc(b.title)}</div>`;
  const img = b.format === "pdf" && !b.pages ? "" : `<img src="${coverUrl(b)}" alt="" />`;
  return `<div class="cover">${ph}${img}${b.format === "pdf" ? `<span class="badge-pdf">PDF</span>` : ""}${extra}</div>`;
}

function sorted(books: Book[]): Book[] {
  const s = view.library.settings.sort;
  const by = [...books];
  if (s === "title") by.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  else if (s === "added") by.sort((a, b) => b.addedMs - a.addedMs);
  else by.sort((a, b) => Math.max(b.openedMs, b.addedMs) - Math.max(a.openedMs, a.addedMs));
  return by;
}

function seriesOrder(books: Book[]): Book[] {
  return [...books].sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || a.title.localeCompare(b.title, undefined, { numeric: true }));
}

function renderLibrary(): void {
  const all = view.library.books;
  const q = query.trim().toLowerCase();
  const books = q ? all.filter((b) => b.title.toLowerCase().includes(q) || b.series.toLowerCase().includes(q)) : all;
  $("empty").hidden = all.length > 0;
  $("chips").hidden = all.length === 0;

  // Continue reading
  const cont = [...all].filter((b) => b.openedMs > 0 && !b.finished).sort((a, b) => b.openedMs - a.openedMs)[0];
  $("continue").innerHTML =
    cont && !q && !series
      ? `<button class="continue" data-open="${cont.id}">
        <div class="c-cover">${b2img(cont)}</div>
        <div class="c-body"><div class="kicker">CONTINUE READING</div><h3>${esc(cont.title)}</h3>
        <p>Page ${cont.page + 1} of ${cont.pages || "?"} · ${cont.format === "pdf" ? "PDF" : "Comic"}</p>
        <div class="bar"><span style="width:${progress(cont)}%"></span></div></div>
      </button>`
      : "";

  const reading = all.filter((b) => b.openedMs > 0 && !b.finished).length;
  const unread = all.filter((b) => !b.openedMs).length;
  const seriesCount = new Set(all.map((b) => b.series)).size;
  const chip = (k: typeof filter, label: string) => `<button class="chip" role="tab" data-filter="${k}" aria-selected="${filter === k}">${label}</button>`;
  $("chips").innerHTML = chip("all", `All · ${all.length}`) + chip("series", `Series · ${seriesCount}`) + chip("reading", `Reading · ${reading}`) + chip("unread", `Unread · ${unread}`);

  const grid = $("grid");
  let html = "";
  if (filter === "series" && !series && !q) {
    const groups = new Map<string, Book[]>();
    for (const b of all) {
      if (!groups.has(b.series)) groups.set(b.series, []);
      groups.get(b.series)!.push(b);
    }
    const list = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
    html = list
      .map(([name, bs]) => {
        const first = seriesOrder(bs)[0];
        const read = bs.filter((b) => b.finished).length;
        return `<button class="tile" data-series="${esc(name)}">${coverHtml(first, `<span class="badge-count">${bs.length}</span>`)}
          <div class="prog"><span style="width:${Math.round((read / bs.length) * 100)}%"></span></div><div class="t-name">${esc(name)}</div></button>`;
      })
      .join("");
  } else {
    let list = books;
    if (series) list = seriesOrder(books.filter((b) => b.series === series));
    else if (filter === "reading") list = sorted(books.filter((b) => b.openedMs > 0 && !b.finished));
    else if (filter === "unread") list = sorted(books.filter((b) => !b.openedMs));
    else list = sorted(books);
    if (series) html += `<button class="back-chip" data-series-back><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>${esc(series)}</button>`;
    html += list
      .map(
        (b) => `<button class="tile" data-open="${b.id}">${coverHtml(b, !b.openedMs ? `<span class="badge-new">NEW</span>` : "")}
        <div class="prog"><span style="width:${progress(b)}%"></span></div><div class="t-name">${esc(b.title)}</div></button>`,
      )
      .join("");
    if (!list.length && all.length) html += `<div class="muted-note">${q ? "No comics match your search." : filter === "reading" ? "Nothing in progress. Open a comic to start." : "You've opened every comic."}</div>`;
  }
  grid.innerHTML = html;
}

function b2img(b: Book): string {
  return b.format === "pdf" && !b.pages ? "" : `<img src="${coverUrl(b)}" alt="" />`;
}

// ---- Importing ------------------------------------------------------------------------------

async function pickFiles(): Promise<Picked[]> {
  if (onMobile) {
    const dest = await call<string>("import_dir");
    const r = await kit<{ files: Picked[] }>("pick_files", { dest });
    return r.files;
  }
  return new Promise((resolve) => {
    const input = $<HTMLInputElement>("file-input");
    input.value = "";
    input.onchange = async () => {
      const out: Picked[] = [];
      for (const f of Array.from(input.files ?? [])) {
        if (!inApp) continue;
        const path = await callRaw<string>("import_bytes", new Uint8Array(await f.arrayBuffer()), { "x-name": f.name });
        out.push({ path, name: f.name, size: f.size });
      }
      if (!inApp) toast("Importing works in the app");
      resolve(out);
    };
    input.click();
  });
}

function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    openSheet(`<h3>${wrong ? "Wrong password" : "This comic is locked"}</h3>
      <p class="sub">${esc(name)} needs a password to open.</p>
      <input id="pw" class="field" type="password" autocomplete="off" placeholder="Password" aria-label="Password" />
      <div class="actions"><button class="btn" id="pw-cancel">Skip</button><button class="btn primary" id="pw-ok">Open</button></div>`);
    const input = $<HTMLInputElement>("pw");
    input.focus();
    const done = (v: string | null) => {
      closeSheet();
      resolve(v);
    };
    $("pw-cancel").addEventListener("click", () => done(null));
    $("pw-ok").addEventListener("click", () => done(input.value));
    input.addEventListener("keydown", (e) => e.key === "Enter" && done(input.value));
  });
}

async function importAll(files: Picked[]): Promise<void> {
  let added = 0;
  let dupes = 0;
  const failed: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    let password: string | null = null;
    for (;;) {
      working(files.length > 1 ? `Importing ${i + 1} of ${files.length}…` : "Importing…");
      try {
        const r = await call<{ view: View; duplicate: boolean }>("import_file", { path: f.path, name: f.name, password });
        setView(r.view);
        if (r.duplicate) dupes++;
        else added++;
        break;
      } catch (e) {
        working(null);
        const msg = String(e);
        if (msg === "password" || msg === "wrong-password") {
          password = await askPassword(f.name, msg === "wrong-password");
          if (password === null) {
            await call("discard_import", { path: f.path }).catch(() => {});
            break;
          }
          continue;
        }
        failed.push(`${f.name}: ${msg}`);
        break;
      }
    }
  }
  working(null);
  coverBust = Date.now();
  renderLibrary();
  if (failed.length) toast(failed.length === 1 ? failed[0] : `${failed.length} files could not be imported`, 4200);
  else if (added) toast(added === 1 ? "Added to your shelf" : `Added ${added} comics`);
  else if (dupes) toast(dupes === 1 ? "That comic is already on your shelf" : "Those comics are already on your shelf");
  if (added) {
    noteGoodMoment();
  }
}

async function importFlow(): Promise<void> {
  try {
    const files = await pickFiles();
    if (files.length) await importAll(files);
  } catch (e) {
    working(null);
    toast(String(e));
  }
}

async function takeOpened(): Promise<void> {
  if (!onMobile) return;
  try {
    const dest = await call<string>("import_dir");
    const r = await kit<{ files: Picked[] }>("take_opened", { dest });
    if (r.files.length) {
      if (isOpen()) closeReaderScreen();
      await importAll(r.files);
      const b = view.library.books.find((x) => r.files.some((f) => f.name === x.sourceName));
      if (b && r.files.length === 1) openBook(b);
    }
  } catch (e) {
    console.warn(e);
  }
}

// ---- Reader glue ---------------------------------------------------------------------------

function bannerColor(c: string): void {
  if (!onMobile) return;
  const adUnitId = platform === "ios" ? BANNER_AD_UNIT.ios : BANNER_AD_UNIT.android;
  kit("show_banner", { adUnitId, background: c }).catch(() => {});
}

function openBook(b: Book, push = true): void {
  resetEnd();
  setBars(true);
  bannerColor("#1d1a14");
  $("screen-library").hidden = true;
  if (push) history.pushState({ reader: true }, "");
  const rb: ReaderBook = { id: b.id, title: b.title, format: b.format, files: b.files, pages: b.pages, page: b.finished ? 0 : b.page };
  const s = view.library.settings;
  void openReader(rb, {
    booksDir: view.booksDir,
    fileSrc,
    mode: s.mode,
    rtl: s.rtl,
    fit: s.fit,
    saveProgress: (id, page) => {
      const bk = view.library.books.find((x) => x.id === id);
      if (bk) {
        bk.page = page;
        bk.openedMs = Date.now();
        if (bk.pages && page >= bk.pages - 1) bk.finished = true;
      }
      if (inApp) void call("set_progress", { id, page }).catch(() => {});
    },
    saveSettings: (patch) => {
      Object.assign(view.library.settings, patch);
      if (inApp) void call<View>("set_settings", { patch }).catch(() => {});
    },
    pdfReady: async (id, pages, cover) => {
      if (!inApp) return;
      try {
        if (cover.length) await callRaw("save_cover", cover, { "x-id": id });
        const v = await call<View>("pdf_ready", { id, pages });
        coverBust = Date.now();
        view = v;
      } catch (e) {
        console.warn(e);
      }
    },
    atEnd: (rb2) => endSheet(rb2),
    more: () => readerMenu(),
    keepAwake: (on) => void kit("keep_awake", { on }).catch(() => {}),
    toast,
  });
}

function closeReaderScreen(): void {
  closeReader();
  $("screen-library").hidden = false;
  setBars(false);
  bannerColor("#ebe4d6");
  renderLibrary();
  askIfDue(4);
}

function nextInSeries(id: string): Book | undefined {
  const b = view.library.books.find((x) => x.id === id);
  if (!b || b.number === null) return undefined;
  return seriesOrder(view.library.books.filter((x) => x.series === b.series && x.id !== b.id && (x.number ?? -1) > (b.number ?? 0)))[0];
}

function endSheet(rb: ReaderBook): void {
  noteGoodMoment(2);
  const nx = nextInSeries(rb.id);
  openSheet(`<h3>You finished ${esc(rb.title)}</h3>
    <p class="sub">${nx ? `Next in the series: ${esc(nx.title)}` : "Nice. Your place is saved on the shelf."}</p>
    <div class="actions">
      <button class="btn" id="end-shelf">Back to shelf</button>
      ${nx ? `<button class="btn primary" id="end-next">Read next</button>` : `<button class="btn primary" id="end-again">Start again</button>`}
    </div>`);
  $("end-shelf").addEventListener("click", () => {
    closeSheet();
    history.back();
  });
  if (nx)
    $("end-next").addEventListener("click", () => {
      closeSheet();
      closeReader();
      openBook(nx, false);
    });
  else
    $("end-again").addEventListener("click", () => {
      closeSheet();
      goTo(0);
    });
}

function readerMenu(): void {
  const s = view.library.settings;
  const rb = currentBook();
  openSheet(`<h3>${rb ? esc(rb.title) : "Reading"}</h3>
    <button class="sheet-row" id="m-fit">Fit page<small>${s.fit === "width" ? "Width" : "Whole page"}</small></button>
    <button class="sheet-row" id="m-first">Go to the first page</button>
    <button class="sheet-row" id="m-done">Mark as finished</button>
    <button class="sheet-row" id="m-close">Back to shelf</button>`);
  $("m-fit").addEventListener("click", () => {
    closeSheet();
    setFit(s.fit === "width" ? "screen" : "width");
    toast(view.library.settings.fit === "width" ? "Pages fill the width; scroll down long pages" : "Whole page on screen");
  });
  $("m-first").addEventListener("click", () => {
    closeSheet();
    goTo(0);
  });
  $("m-done").addEventListener("click", async () => {
    closeSheet();
    if (rb && inApp) await run("set_finished", { id: rb.id, finished: true });
    toast("Marked as finished");
  });
  $("m-close").addEventListener("click", () => {
    closeSheet();
    history.back();
  });
}

// ---- Book actions (long press) ------------------------------------------------------------------

function bookMenu(b: Book): void {
  const mb = (b.size / 1048576).toFixed(b.size > 100 * 1048576 ? 0 : 1);
  openSheet(`<h3>${esc(b.title)}</h3>
    <p class="sub">${b.pages || "?"} pages · ${b.format === "pdf" ? "PDF" : "Comic"} · ${mb} MB</p>
    <button class="sheet-row" id="b-open">${b.openedMs && !b.finished ? "Continue reading" : "Read"}</button>
    <button class="sheet-row" id="b-mark">${b.finished ? "Mark as unread" : "Mark as finished"}</button>
    <button class="sheet-row" id="b-rename">Rename</button>
    <button class="sheet-row danger" id="b-delete">Remove from shelf</button>`);
  $("b-open").addEventListener("click", () => {
    closeSheet();
    openBook(b);
  });
  $("b-mark").addEventListener("click", async () => {
    closeSheet();
    await run("set_finished", { id: b.id, finished: !b.finished });
  });
  $("b-rename").addEventListener("click", () => {
    openSheet(`<h3>Rename</h3><input id="rn" class="field" maxlength="120" value="${esc(b.title)}" aria-label="Title" />
      <div class="actions"><button class="btn" id="rn-cancel">Cancel</button><button class="btn primary" id="rn-ok">Save</button></div>`);
    const input = $<HTMLInputElement>("rn");
    input.focus();
    $("rn-cancel").addEventListener("click", closeSheet);
    $("rn-ok").addEventListener("click", async () => {
      if (await run("rename_book", { id: b.id, title: input.value })) closeSheet();
    });
  });
  $("b-delete").addEventListener("click", () => {
    openSheet(`<h3>Remove ${esc(b.title)}?</h3><p class="sub">It is deleted from Inkspread. The file you imported it from is not touched.</p>
      <div class="actions"><button class="btn" id="d-cancel">Cancel</button><button class="btn red" id="d-ok">Remove</button></div>`);
    $("d-cancel").addEventListener("click", closeSheet);
    $("d-ok").addEventListener("click", async () => {
      if (await run("delete_book", { id: b.id })) {
        closeSheet();
        toast("Removed");
      }
    });
  });
}

// ---- Sheets -------------------------------------------------------------------------------------

function openSheet(html: string): void {
  $("sheet").innerHTML = html;
  $("sheet").hidden = false;
  $("scrim").hidden = false;
}

function closeSheet(): void {
  $("sheet").hidden = true;
  $("scrim").hidden = true;
  $("sheet").innerHTML = "";
}

// ---- Wiring ---------------------------------------------------------------------------------------

function wire(): void {
  wireReader();
  $("btn-import").addEventListener("click", () => void importFlow());
  $("btn-import-2").addEventListener("click", () => void importFlow());
  $("btn-search").addEventListener("click", () => {
    const row = $("search-row");
    row.hidden = !row.hidden;
    $("btn-search").setAttribute("aria-pressed", String(!row.hidden));
    if (!row.hidden) $("search").focus();
    else {
      query = "";
      $<HTMLInputElement>("search").value = "";
      renderLibrary();
    }
  });
  $<HTMLInputElement>("search").addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value;
    renderLibrary();
  });
  $("scrim").addEventListener("click", closeSheet);
  // A cover that fails to load leaves the coloured title tile underneath.
  $("screen-library").addEventListener("error", (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "IMG") t.remove();
  }, true);
  $("r-back").addEventListener("click", () => history.back());

  // Library taps and long presses.
  const lib = $("screen-library");
  let pressTimer = 0;
  let pressed: HTMLElement | null = null;
  let longFired = false;
  lib.addEventListener("pointerdown", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-open]");
    pressed = t;
    longFired = false;
    if (t)
      pressTimer = window.setTimeout(() => {
        longFired = true;
        const b = view.library.books.find((x) => x.id === t.dataset.open);
        if (b) bookMenu(b);
      }, 520);
  });
  const cancel = () => window.clearTimeout(pressTimer);
  lib.addEventListener("pointerup", cancel);
  lib.addEventListener("pointercancel", cancel);
  lib.addEventListener("pointermove", (e) => {
    if (pressed && (Math.abs(e.movementX) > 3 || Math.abs(e.movementY) > 3)) cancel();
  });
  lib.addEventListener("contextmenu", (e) => e.preventDefault());
  lib.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (longFired) {
      longFired = false;
      return;
    }
    const chip = t.closest<HTMLElement>("[data-filter]");
    if (chip) {
      filter = chip.dataset.filter as typeof filter;
      series = null;
      renderLibrary();
      return;
    }
    if (t.closest("[data-series-back]")) {
      series = null;
      renderLibrary();
      return;
    }
    const s = t.closest<HTMLElement>("[data-series]");
    if (s) {
      series = s.dataset.series!;
      history.pushState({ series: true }, "");
      renderLibrary();
      return;
    }
    const o = t.closest<HTMLElement>("[data-open]");
    if (o) {
      const b = view.library.books.find((x) => x.id === o.dataset.open);
      if (b) openBook(b);
    }
  });

  // Android back: sheet, then reader, then series, then leave.
  history.replaceState({ root: true }, "");
  window.addEventListener("popstate", () => {
    if (!$("sheet").hidden) {
      closeSheet();
      if (isOpen()) history.pushState({ reader: true }, "");
      return;
    }
    if (isOpen()) {
      const id = currentBook()?.id;
      const p = currentPage();
      closeReaderScreen();
      if (id) {
        const b = view.library.books.find((x) => x.id === id);
        if (b) b.page = Math.max(b.page, p);
      }
      return;
    }
    if (series) {
      series = null;
      renderLibrary();
    }
  });
  onKit("opened", () => void takeOpened());
}

async function start(): Promise<void> {
  wire();
  // Debug builds only: hooks for the emulator smoke test (scripts/smoke).
  if (import.meta.env.TAURI_ENV_DEBUG === "true") {
    (window as unknown as Record<string, unknown>).__ink = {
      importAll,
      open: (id: string) => {
        const b = view.library.books.find((x) => x.id === id || x.title === id);
        if (b) openBook(b);
        return !!b;
      },
      menu: (title: string) => {
        const b = view.library.books.find((x) => x.title === title);
        if (b) bookMenu(b);
      },
      view: () => view,
    };
  }
  void setupChrome("#ebe4d6", false);
  if (inApp) {
    setView(await call<View>("library"));
    void takeOpened();
  } else {
    // Browser preview (npm run dev): sample books unpacked by the Rust engine into public/dev.
    try {
      const library = (await (await fetch("/dev/library.json")).json()) as Library;
      setView({ library, booksDir: "/dev/books" });
    } catch {
      renderLibrary();
    }
  }
  const p = new URLSearchParams(location.search);
  if (p.get("filter") === "series") {
    filter = "series";
    renderLibrary();
  }
  const open = p.get("open");
  if (open) {
    const b = view.library.books.find((x) => x.id === open);
    if (b) {
      if (p.get("mode")) view.library.settings.mode = p.get("mode") as Mode;
      openBook(b);
    }
  }
}

void start();
