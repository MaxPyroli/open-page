import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { open, ask } from "@tauri-apps/plugin-dialog";
import { initDraw, makeInkLayer, redrawInk, setDrawing } from "./draw";
import { extractHighlights } from "./highlights";
import { initSign, makeSigLayer, redrawSignatures } from "./sign";
import { initTextBoxes, makeTextLayer, redrawTextBoxes, setTyping } from "./textbox";
import { initForms, loadFields, makeFormLayer } from "./forms";
import { initAnnotate, makeHlLayer, fromStored, resetForDocument, updateTitle, saveDoc, setDirty, dirty, markSaved, currentDocument } from "./annotate";
import { initOrganize } from "./organize";
import { checkForUpdate, autoCheckEnabled, setAutoCheck } from "./update";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const els = {
  viewer: $("viewer"),
  pages: $("pages"),
  welcome: $("welcome"),
  frame: $<HTMLIFrameElement>("html-frame"),
  error: $("error"),
  pageInput: $<HTMLInputElement>("page-input"),
  pageTotal: $("page-total"),
  zoomLabel: $("zoom-label"),
  searchInput: $<HTMLInputElement>("search-input"),
  searchCount: $("search-count"),
  theme: $("btn-theme"),
};

// ---------------------------------------------------------------- état

interface PageView {
  index: number; // 1-based
  el: HTMLDivElement;
  page: PDFPageProxy | null;
  baseWidth: number; // largeur à l'échelle 1
  baseHeight: number;
  rendered: boolean;
  renderToken: number;
  renderTask: RenderTask | null;
}

let pdf: PDFDocumentProxy | null = null;
let pdfTask: PDFDocumentLoadingTask | null = null;
let views: PageView[] = [];
let scale = 1;
let fitWidth = true;
let observer: IntersectionObserver | null = null;
let loadId = 0; // invalide les chargements obsolètes

// ---------------------------------------------------------------- utilitaires

function showError(msg: string) {
  els.error.textContent = msg;
  els.error.hidden = false;
  window.setTimeout(() => (els.error.hidden = true), 6000);
}

function setMode(mode: "none" | "pdf" | "html") {
  if (mode !== "pdf") {
    setDrawing(false);
    setTyping(false);
  }
  document.body.classList.remove("mode-none", "mode-pdf", "mode-html");
  document.body.classList.add(`mode-${mode}`);
  els.welcome.hidden = mode !== "none";
  els.pages.hidden = mode !== "pdf";
  els.frame.hidden = mode !== "html";
  els.viewer.style.overflow = mode === "html" ? "hidden" : "auto";
}

function fileName(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

// ---------------------------------------------------------------- ouverture

// Historique : les 10 derniers documents, gardés en local (jamais envoyés nulle part).
const RECENT_MAX = 10;
function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem("recent") ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch { return []; }
}
function saveRecent(list: string[]) {
  try { localStorage.setItem("recent", JSON.stringify(list.slice(0, RECENT_MAX))); } catch { /* ignoré */ }
  renderRecent();
}
function addRecent(path: string) { saveRecent([path, ...loadRecent().filter((p) => p !== path)]); }
function removeRecent(path: string) { saveRecent(loadRecent().filter((p) => p !== path)); }

function renderRecent() {
  const list = loadRecent();
  const box = $("recent");
  box.hidden = list.length === 0;
  $("recent-list").replaceChildren(
    ...list.map((p) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.className = "link";
      b.title = p;
      b.textContent = fileName(p);
      b.addEventListener("click", () => void openPath(p));
      li.appendChild(b);
      return li;
    }),
  );
}
$("btn-clear-recent").addEventListener("click", () => saveRecent([]));
renderRecent();

/** `keepView` : rechargement du document affiché (après enregistrement), sans bouger le zoom ni la position. */
async function openPath(path: string, keepView = false) {
  const lower = path.toLowerCase();
  if (dirty && !(await ask("Des annotations ne sont pas enregistrées. Ouvrir un autre fichier quand même ?", { title: "Open Page", kind: "warning", okLabel: "Ouvrir", cancelLabel: "Annuler" }))) return;
  try {
    if (lower.endsWith(".pdf")) {
      await openPdf(path, keepView);
    } else if (lower.endsWith(".html") || lower.endsWith(".htm")) {
      await openHtml(path);
    } else {
      showError("Format non pris en charge (PDF ou HTML uniquement).");
      return;
    }
    addRecent(path);
    await updateTitle(fileName(path));
  } catch (e) {
    if (String((e as Error)?.message ?? e).includes("Impossible de lire")) removeRecent(path); // fichier déplacé ou supprimé
    showError(`Impossible d'ouvrir ${fileName(path)} : ${String((e as Error)?.message ?? e)}`);
  }
}

async function chooseFile() {
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "PDF et HTML", extensions: ["pdf", "html", "htm"] }],
  });
  if (typeof picked === "string") await openPath(picked);
}

/**
 * URL `asset:` d'un fichier local, avec les `/` du chemin conservés.
 * (`convertFileSrc` encode tout le chemin, `/` compris : le navigateur ne retrouve alors
 * plus le dossier du fichier et les images / CSS relatifs de la page HTML sont cassés.)
 */
function assetUrl(path: string): string {
  const base = convertFileSrc(""); // ex. "asset://localhost/" ou "http://asset.localhost/"
  return base + path.replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/");
}

async function openHtml(path: string) {
  closePdf();
  await invoke("allow_dir", { path });
  setMode("html");
  els.frame.src = assetUrl(path);
}

// Scripts des pages HTML : bloqués par défaut, option mémorisée.
const scriptsBtn = $("btn-scripts");
let scriptsOn = false;
try { scriptsOn = localStorage.getItem("html-scripts") === "1"; } catch { /* ignoré */ }

function applyScripts(reload: boolean) {
  els.frame.setAttribute("sandbox", scriptsOn ? "allow-same-origin allow-scripts" : "allow-same-origin");
  scriptsBtn.textContent = scriptsOn ? "Scripts : Oui" : "Scripts : Non";
  scriptsBtn.setAttribute("aria-pressed", String(scriptsOn));
  // Un changement de sandbox ne s'applique qu'au prochain chargement.
  if (reload && els.frame.getAttribute("src")) els.frame.src = els.frame.src;
}
scriptsBtn.addEventListener("click", () => {
  scriptsOn = !scriptsOn;
  try { localStorage.setItem("html-scripts", scriptsOn ? "1" : "0"); } catch { /* ignoré */ }
  applyScripts(true);
});
applyScripts(false);

async function openPdf(path: string, keepView = false) {
  const myLoad = ++loadId;
  const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_file", { path }));
  // Les surlignages déjà enregistrés par Open Page redeviennent modifiables.
  // Si pdf-lib ne sait pas lire le fichier (chiffré, abîmé), on l'affiche tel quel.
  const own = await extractHighlights(bytes).catch(() => ({ bytes, found: [] }));
  const task = pdfjs.getDocument({
    data: own.bytes.slice(), // pdf.js détache son buffer : on garde le nôtre pour l'enregistrement
    cMapUrl: "/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/standard_fonts/",
  });
  const doc = await task.promise;
  const saved = await fromStored(doc, own.found);
  if (myLoad !== loadId) {
    void task.destroy();
    return;
  }

  // Mêmes pages, mêmes tailles : on reprend les images déjà rendues pour éviter tout clignotement.
  const kept = keepView && pdf ? {
    scale,
    fitWidth,
    top: els.viewer.scrollTop,
    left: els.viewer.scrollLeft,
    pages: views.map((v) => ({ width: v.baseWidth, height: v.baseHeight, canvas: v.el.querySelector("canvas") })),
  } : null;

  closePdf();
  els.frame.removeAttribute("src");
  resetForDocument(own.bytes, path, saved.marks, saved.ink, saved.signed, saved.texts);
  pdf = doc;
  pdfTask = task;
  setMode("pdf");
  els.pageTotal.textContent = `/ ${doc.numPages}`;
  els.pageInput.max = String(doc.numPages);
  if (!kept) {
    els.pageInput.value = "1";
    els.viewer.scrollTop = 0;
  }
  clearSearch();

  const first = await doc.getPage(1);
  if (myLoad !== loadId) return;
  const vp = first.getViewport({ scale: 1 });
  fitWidth = kept ? kept.fitWidth : true;
  if (kept) scale = kept.scale;
  views = [];
  els.pages.replaceChildren();
  observer?.disconnect();
  observer = new IntersectionObserver(onIntersect, { root: els.viewer, rootMargin: "1500px 0px" });

  for (let i = 1; i <= doc.numPages; i++) {
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.page = String(i);
    const v: PageView = {
      index: i,
      el,
      page: i === 1 ? first : null,
      baseWidth: kept?.pages[i - 1]?.width ?? vp.width,
      baseHeight: kept?.pages[i - 1]?.height ?? vp.height,
      rendered: false,
      renderToken: 0,
      renderTask: null,
    };
    views.push(v);
    els.pages.appendChild(el);
    const canvas = kept?.pages[i - 1]?.canvas;
    if (canvas) el.append(canvas, makeHlLayer(i), makeInkLayer(i), makeTextLayer(i), makeSigLayer(i));
  }
  applyScale(kept ? kept.scale : computeFitScale(), undefined, 1); // pages encore sans hauteur : on force la page 1
  if (kept) {
    els.viewer.scrollTop = kept.top;
    els.viewer.scrollLeft = kept.left;
    els.pageInput.value = String(currentPage());
  }
  views.forEach((v) => observer!.observe(v.el));
  void measureAllPages(doc, myLoad);
}

function closePdf() {
  observer?.disconnect();
  views.forEach((v) => v.renderTask?.cancel());
  views = [];
  els.pages.replaceChildren();
  if (pdfTask) void pdfTask.destroy();
  pdfTask = null;
  pdf = null;
}

/** Récupère la vraie taille de chaque page en arrière-plan (documents à formats mixtes). */
async function measureAllPages(doc: PDFDocumentProxy, myLoad: number) {
  for (const v of views) {
    if (myLoad !== loadId) return;
    if (!v.page) v.page = await doc.getPage(v.index);
    const vp = v.page.getViewport({ scale: 1 });
    if (vp.width !== v.baseWidth || vp.height !== v.baseHeight) {
      v.baseWidth = vp.width;
      v.baseHeight = vp.height;
      sizePage(v);
    }
  }
}

// ---------------------------------------------------------------- mise en page / zoom

function sizePage(v: PageView) {
  v.el.style.width = `${Math.floor(v.baseWidth * scale)}px`;
  v.el.style.height = `${Math.floor(v.baseHeight * scale)}px`;
}

function computeFitScale() {
  const maxW = Math.max(...views.map((v) => v.baseWidth), 1);
  return Math.max(0.1, (els.viewer.clientWidth - 32) / maxW);
}

interface Anchor { vx: number; vy: number }

/** Repère le point sous l'ancre par rapport à sa page : les marges, elles, ne changent pas d'échelle. */
function spotAt({ vx, vy }: Anchor) {
  const vr = els.viewer.getBoundingClientRect();
  const x = vr.left + vx;
  const y = vr.top + vy;
  const v = views.find((p) => p.el.getBoundingClientRect().bottom >= y) ?? views[views.length - 1];
  if (!v) return null;
  const r = v.el.getBoundingClientRect();
  return { el: v.el, x, y, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
}

/** Change l'échelle. Avec `anchor`, le point sous le curseur reste en place. */
function applyScale(next: number, anchor?: Anchor, forcePage?: number) {
  const page = forcePage ?? currentPage();
  const spot = anchor ? spotAt(anchor) : null;
  scale = Math.min(5, Math.max(0.1, next));
  els.zoomLabel.textContent = `${Math.round(scale * 100)} %`;
  els.pages.style.setProperty("--total-scale-factor", String(scale));
  els.pages.style.setProperty("--scale-factor", String(scale));
  for (const v of views) {
    stopRender(v); // l'ancienne image reste affichée jusqu'à ce que la nette soit prête
    sizePage(v);
    v.el.querySelector(".hl-layer")?.replaceWith(makeHlLayer(v.index));
    v.el.querySelector(".form-layer")?.replaceWith(makeFormLayer(v.index));
  }
  redrawInk();
  redrawTextBoxes();
  redrawSignatures();
  if (spot) {
    const r = spot.el.getBoundingClientRect();
    els.viewer.scrollLeft += r.left + spot.fx * r.width - spot.x;
    els.viewer.scrollTop += r.top + spot.fy * r.height - spot.y;
  } else {
    views[page - 1]?.el.scrollIntoView({ block: "start" });
  }
  // Re-déclenche le rendu des pages visibles.
  observer?.disconnect();
  views.forEach((v) => observer?.observe(v.el));
}

/**
 * Zoom fluide centré sur un point (trackpad, pincement, Ctrl+molette).
 * Pendant le geste on met simplement la zone à l'échelle (CSS, instantané) ;
 * les pages ne sont re-rendues nettes qu'une fois le geste terminé.
 */
let pinch: { factor: number; anchor: Anchor; timer: number } | null = null;

function zoomAt(factor: number, clientX: number, clientY: number, immediate = false) {
  if (!pdf) return;
  fitWidth = false;
  if (!pinch) {
    const vr = els.viewer.getBoundingClientRect();
    const vx = clientX - vr.left;
    const vy = clientY - vr.top;
    const cx = els.viewer.scrollLeft + vx;
    const cy = els.viewer.scrollTop + vy;
    pinch = { factor: 1, anchor: { vx, vy }, timer: 0 };
    els.pages.style.transformOrigin = `${cx - els.pages.offsetLeft}px ${cy - els.pages.offsetTop}px`;
  }
  pinch.factor = Math.min(5 / scale, Math.max(0.1 / scale, pinch.factor * factor));
  els.pages.style.transform = `scale(${pinch.factor})`;
  els.zoomLabel.textContent = `${Math.round(scale * pinch.factor * 100)} %`;
  window.clearTimeout(pinch.timer);
  if (immediate) commitZoom();
  else pinch.timer = window.setTimeout(commitZoom, 140);
}

function commitZoom() {
  if (!pinch) return;
  const p = pinch;
  pinch = null;
  window.clearTimeout(p.timer);
  els.pages.style.transform = "";
  els.pages.style.transformOrigin = "";
  applyScale(scale * p.factor, p.anchor);
}

/** Zoom des boutons / raccourcis : centré sur le milieu de la zone visible. */
function zoomBy(factor: number) {
  const r = els.viewer.getBoundingClientRect();
  zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2, true);
}

// ---------------------------------------------------------------- rendu paresseux

function onIntersect(entries: IntersectionObserverEntry[]) {
  for (const entry of entries) {
    const v = views[Number((entry.target as HTMLElement).dataset.page) - 1];
    if (!v) continue;
    if (entry.isIntersecting) void renderPage(v);
    else cancelRender(v);
  }
}

/** Interrompt le rendu en cours en gardant l'image affichée (elle s'étire à la nouvelle taille). */
function stopRender(v: PageView) {
  v.renderToken++;
  v.renderTask?.cancel();
  v.renderTask = null;
  v.rendered = false;
}

/** Page sortie de la zone visible : on libère son contenu. */
function cancelRender(v: PageView) {
  stopRender(v);
  v.el.replaceChildren();
}

async function renderPage(v: PageView) {
  if (!pdf || v.rendered) return;
  const token = ++v.renderToken;
  const doc = pdf;
  v.rendered = true;
  try {
    if (!v.page) v.page = await doc.getPage(v.index);
    if (token !== v.renderToken) return;

    const viewport = v.page.getViewport({ scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    const ctx = canvas.getContext("2d")!;

    // Les champs de formulaire sont affichés en HTML par-dessus : on ne les dessine pas deux fois.
    const hasFields = await loadFields(v.index, v.page);
    if (token !== v.renderToken) return;

    const task = v.page.render({
      annotationMode: hasFields ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE,
      canvas,
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    v.renderTask = task;
    await task.promise;
    if (token !== v.renderToken) return;

    // Échange d'un seul coup : l'ancienne image reste visible jusqu'ici.
    const textDiv = document.createElement("div");
    textDiv.className = "textLayer";
    v.el.replaceChildren(canvas, makeHlLayer(v.index), textDiv, makeInkLayer(v.index), makeFormLayer(v.index), makeTextLayer(v.index), makeSigLayer(v.index));
    const textLayer = new pdfjs.TextLayer({
      textContentSource: v.page.streamTextContent(),
      container: textDiv,
      viewport,
    });
    await textLayer.render();
    if (token === v.renderToken) highlightPage(v);
  } catch (e) {
    if ((e as Error)?.name === "RenderingCancelledException") return;
    v.rendered = false;
    console.error(e);
  }
}

// ---------------------------------------------------------------- navigation

function currentPage(): number {
  if (!views.length) return 1;
  const top = els.viewer.getBoundingClientRect().top + 8;
  let best = 1;
  for (const v of views) {
    const r = v.el.getBoundingClientRect();
    if (r.bottom > top + 20) {
      best = v.index;
      break;
    }
  }
  return best;
}

function goToPage(n: number) {
  if (!pdf) return;
  const i = Math.min(pdf.numPages, Math.max(1, Math.round(n)));
  views[i - 1]?.el.scrollIntoView({ block: "start" });
  els.pageInput.value = String(i);
}

let scrollQueued = false;
els.viewer.addEventListener("scroll", () => {
  if (scrollQueued || !pdf) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    if (document.activeElement !== els.pageInput) els.pageInput.value = String(currentPage());
  });
});

// ---------------------------------------------------------------- recherche

interface Hit { page: number; occurrence: number }
let hits: Hit[] = [];
let hitIndex = -1;
let query = "";
let searchToken = 0;

function clearSearch() {
  searchToken++;
  hits = [];
  hitIndex = -1;
  query = "";
  els.searchCount.textContent = "";
  els.searchInput.value = "";
}

async function runSearch(text: string) {
  const token = ++searchToken;
  query = text.trim().toLowerCase();
  hits = [];
  hitIndex = -1;
  els.searchCount.textContent = "";
  views.forEach((v) => v.rendered && highlightPage(v));
  if (!pdf || !query) return;
  const doc = pdf;
  els.searchCount.textContent = "…";
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    if (token !== searchToken) return;
    let occurrence = 0;
    for (const item of content.items) {
      if (!("str" in item)) continue;
      let from = 0;
      const s = item.str.toLowerCase();
      while ((from = s.indexOf(query, from)) !== -1) {
        hits.push({ page: p, occurrence: occurrence++ });
        from += query.length;
      }
    }
  }
  els.searchCount.textContent = hits.length ? `0 / ${hits.length}` : "0";
  views.forEach((v) => v.rendered && highlightPage(v));
  if (hits.length) stepHit(1);
}

function stepHit(dir: 1 | -1) {
  if (!hits.length) return;
  hitIndex = (hitIndex + dir + hits.length) % hits.length;
  els.searchCount.textContent = `${hitIndex + 1} / ${hits.length}`;
  const hit = hits[hitIndex];
  goToPage(hit.page);
  views.forEach((v) => v.rendered && highlightPage(v));
  requestAnimationFrame(() =>
    views[hit.page - 1]?.el.querySelector("span.hit.current")?.scrollIntoView({ block: "center" }),
  );
}

/** Surligne les segments de texte contenant la requête sur une page rendue. */
function highlightPage(v: PageView) {
  const spans = v.el.querySelectorAll<HTMLSpanElement>(".textLayer span:not(.markedContent)");
  let occurrence = 0;
  const current = hits[hitIndex];
  spans.forEach((span) => {
    span.classList.remove("hit", "current");
    if (!query) return;
    const s = (span.textContent ?? "").toLowerCase();
    let from = 0;
    let found = false;
    let isCurrent = false;
    while ((from = s.indexOf(query, from)) !== -1) {
      found = true;
      if (current && current.page === v.index && current.occurrence === occurrence) isCurrent = true;
      occurrence++;
      from += query.length;
    }
    if (found) span.classList.add("hit");
    if (isCurrent) span.classList.add("current");
  });
}

// ---------------------------------------------------------------- événements UI

$("btn-open").addEventListener("click", chooseFile);
$("btn-open-welcome").addEventListener("click", chooseFile);
$("btn-prev").addEventListener("click", () => goToPage(currentPage() - 1));
$("btn-next").addEventListener("click", () => goToPage(currentPage() + 1));
els.pageInput.addEventListener("change", () => goToPage(Number(els.pageInput.value) || 1));
$("btn-zoom-in").addEventListener("click", () => zoomBy(1.2));
$("btn-zoom-out").addEventListener("click", () => zoomBy(1 / 1.2));
$("btn-fit").addEventListener("click", () => {
  fitWidth = true;
  if (views.length) applyScale(computeFitScale());
});
$("btn-search-next").addEventListener("click", () => stepHit(1));
$("btn-search-prev").addEventListener("click", () => stepHit(-1));

let searchTimer = 0;
els.searchInput.addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void runSearch(els.searchInput.value), 250);
});
els.searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") stepHit(e.shiftKey ? -1 : 1);
  if (e.key === "Escape") {
    clearSearch();
    els.searchInput.blur();
    views.forEach((v) => v.rendered && highlightPage(v));
  }
});

// Thème : Auto (suit le système) → Clair → Sombre. « Sombre » assombrit aussi les pages.
type Theme = "auto" | "light" | "dark";
const THEMES: Theme[] = ["auto", "light", "dark"];
const THEME_LABEL: Record<Theme, string> = { auto: "Thème : Auto", light: "Thème : Clair", dark: "Thème : Sombre" };
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
let theme: Theme = "auto";

function applyTheme(t: Theme, save = true) {
  theme = t;
  const root = document.documentElement;
  if (t === "auto") root.removeAttribute("data-theme");
  else root.dataset.theme = t;
  document.body.classList.toggle("night", t === "dark" || (t === "auto" && systemDark.matches));
  els.theme.textContent = THEME_LABEL[t];
  if (save) {
    try { localStorage.setItem("theme", t); } catch { /* ignoré */ }
  }
}
els.theme.addEventListener("click", () => applyTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]));
systemDark.addEventListener("change", () => applyTheme(theme, false));

window.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return; // une boîte ouverte garde le clavier
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "s" && pdf) { e.preventDefault(); void saveDoc(e.shiftKey); }
  else if (mod && e.key.toLowerCase() === "o") { e.preventDefault(); void chooseFile(); }
  else if (mod && e.key.toLowerCase() === "f" && pdf) { e.preventDefault(); els.searchInput.focus(); els.searchInput.select(); }
  else if (mod && (e.key === "+" || e.key === "=")) { e.preventDefault(); zoomBy(1.2); }
  else if (mod && e.key === "-") { e.preventDefault(); zoomBy(1 / 1.2); }
  else if (mod && e.key === "0") { e.preventDefault(); fitWidth = true; if (views.length) applyScale(computeFitScale()); }
});

els.viewer.addEventListener("wheel", (e) => {
  if (!e.ctrlKey || !pdf) return;
  e.preventDefault();
  // Un cran de molette ≈ ±22 % ; un pincement de trackpad envoie de petits deltas → zoom progressif.
  const unit = e.deltaMode === 1 ? 33 : 1;
  zoomAt(Math.exp(-e.deltaY * unit * 0.0025), e.clientX, e.clientY);
}, { passive: false });

// La webview a son propre zoom (nécessaire pour recevoir le pincement du trackpad) : on le neutralise.
window.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

// Pincement tactile à deux doigts.
let lastPinchDist = 0;
const touchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
els.viewer.addEventListener("touchstart", (e) => {
  lastPinchDist = e.touches.length === 2 ? touchDist(e.touches) : 0;
}, { passive: true });
els.viewer.addEventListener("touchmove", (e) => {
  if (e.touches.length !== 2 || !pdf) return;
  e.preventDefault();
  const d = touchDist(e.touches);
  if (lastPinchDist > 0) {
    zoomAt(d / lastPinchDist, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
  }
  lastPinchDist = d;
}, { passive: false });
els.viewer.addEventListener("touchend", () => { lastPinchDist = 0; }, { passive: true });

let resizeTimer = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => { if (fitWidth && views.length) applyScale(computeFitScale()); }, 120);
});

// ---------------------------------------------------------------- à propos

const about = $<HTMLDialogElement>("about");
const privacyFrame = $<HTMLIFrameElement>("privacy-frame");
const aboutMain = $("about-main");
const privacyBtn = $("btn-privacy");

const licencesBtn = $("btn-licences");

/** Affiche une page jointe à l'appli dans « À propos », ou revient à l'écran principal. */
function showPage(page: "confidentialite" | "licences" | null) {
  privacyFrame.hidden = !page;
  aboutMain.hidden = Boolean(page);
  if (page) {
    privacyFrame.src = `/${page}.html`;
    privacyFrame.title = page === "licences" ? "Licences" : "Confidentialité";
  }
  privacyBtn.textContent = page === "confidentialite" ? "Retour" : "Confidentialité";
  licencesBtn.textContent = page === "licences" ? "Retour" : "Licences";
}

$("btn-about").addEventListener("click", async () => {
  showPage(null);
  try { $("about-version").textContent = `Version ${await getVersion()}`; } catch { /* hors Tauri */ }
  about.showModal();
});
privacyBtn.addEventListener("click", () => showPage(privacyBtn.textContent === "Retour" ? null : "confidentialite"));
licencesBtn.addEventListener("click", () => showPage(licencesBtn.textContent === "Retour" ? null : "licences"));
$("btn-about-close").addEventListener("click", () => about.close());
about.addEventListener("click", (e) => { if (e.target === about) about.close(); });

// Menu « ⋯ » : il se referme après une action (sauf le thème, qu'on essaie plusieurs fois).
const moreMenu = $("more-menu");
const autoBtn = $("btn-autoupdate");
// Version Microsoft Store : les mises à jour passent par le Store, rien à proposer ici.
const STORE = import.meta.env.VITE_STORE === "1";
if (STORE) { autoBtn.remove(); $("btn-update").remove(); }
const showAuto = () => { autoBtn.textContent = `Vérifier au lancement : ${autoCheckEnabled() ? "Oui" : "Non"}`; };
showAuto();
autoBtn.addEventListener("click", () => { setAutoCheck(!autoCheckEnabled()); showAuto(); });
if (!STORE) $("btn-update").addEventListener("click", () => void checkForUpdate(true));
moreMenu.addEventListener("click", (e) => {
  const button = (e.target as Element).closest("button");
  if (button && button !== els.theme && button !== autoBtn) moreMenu.hidePopover();
});
// Vérification discrète quelques secondes après le lancement (jamais en développement).
if (!import.meta.env.DEV && !STORE) window.setTimeout(() => { if (autoCheckEnabled()) void checkForUpdate(false); }, 4000);

// ---------------------------------------------------------------- démarrage

window.addEventListener("DOMContentLoaded", async () => {
  setMode("none");
  let saved: string | null = null;
  try { saved = localStorage.getItem("theme"); } catch { /* ignoré */ }
  applyTheme(THEMES.includes(saved as Theme) ? (saved as Theme) : "auto", false);

  await getCurrentWebview().onDragDropEvent((event) => {
    const p = event.payload;
    if (p.type === "enter" || p.type === "over") document.body.classList.add("dragging");
    else document.body.classList.remove("dragging");
    if (p.type === "drop" && p.paths.length) void openPath(p.paths[0]);
  });

  // Fermeture avec des annotations non enregistrées : on prévient avant de les perdre.
  await getCurrentWindow().onCloseRequested(async (event) => {
    if (dirty && !(await ask("Des annotations ne sont pas enregistrées. Fermer quand même ?", { title: "Open Page", kind: "warning", okLabel: "Fermer", cancelLabel: "Annuler" }))) event.preventDefault();
  });

  const initial = await invoke<string | null>("initial_file");
  if (initial) await openPath(initial);
});

// ---------------------------------------------------------------- annotations

initDraw({
  viewer: els.viewer,
  getScale: () => scale,
  pageEls: () => views.map((v) => ({ index: v.index, el: v.el })),
  markDirty: () => setDirty(true),
});
$("btn-draw").addEventListener("click", () => setTyping(false));

initSign({
  viewer: els.viewer,
  getScale: () => scale,
  pageEls: () => views.map((v) => ({ index: v.index, el: v.el })),
  markDirty: () => setDirty(true),
  beforePlace: () => { setDrawing(false); setTyping(false); },
});

initForms({
  getScale: () => scale,
  pageEls: () => views.map((v) => ({ index: v.index, el: v.el })),
  markDirty: () => setDirty(true),
});

initTextBoxes({
  viewer: els.viewer,
  getScale: () => scale,
  pageEls: () => views.map((v) => ({ index: v.index, el: v.el })),
  markDirty: () => setDirty(true),
  beforeAdd: () => setDrawing(false),
});

initOrganize({
  current: currentDocument,
  saved: async (path) => {
    markSaved(); // les annotations en cours sont dans le fichier écrit
    await openPath(path);
  },
  showError,
});

initAnnotate({
  viewer: els.viewer,
  getPdf: () => pdf,
  getScale: () => scale,
  getPageEl: (n) => views[n - 1]?.el,
  pageEls: () => views.map((v) => ({ index: v.index, el: v.el })),
  redraw: () => {
    for (const v of views) v.el.querySelector(".hl-layer")?.replaceWith(makeHlLayer(v.index));
  },
  showError,
  fileName,
  open: openPath,
});
