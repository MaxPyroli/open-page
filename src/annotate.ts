// Surlignage, notes et enregistrement. Branché sur le lecteur par `initAnnotate` (voir main.ts).
import { invoke } from "@tauri-apps/api/core";
import { ask, save } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { COLORS, writeHighlights, type Highlight, type Rect, type Stored } from "./highlights";
import { drawing, resetStrokes, strokes, type Stroke } from "./draw";
import { resetSignatures, signatures, type Signature } from "./sign";
import { resetTextBoxes, textBoxes, typing, type TextBox } from "./textbox";
import { fieldChanges, resetForms } from "./forms";

/** Ce que le lecteur expose à la couche d'annotation. */
export interface Host {
  viewer: HTMLElement;
  getPdf(): PDFDocumentProxy | null;
  getScale(): number;
  getPageEl(page: number): HTMLElement | undefined;
  /** Éléments `.page` actuellement présents (pour retrouver la page d'un rectangle). */
  pageEls(): { index: number; el: HTMLElement }[];
  /** Redessine les couches de surlignage des pages déjà rendues. */
  redraw(): void;
  showError(msg: string): void;
  fileName(path: string): string;
  /** Ouvre un chemin (utilisé pour recharger après enregistrement, avec `keepView`). */
  open(path: string, keepView?: boolean): Promise<void>;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export let highlights: Highlight[] = [];
export let dirty = false;
let pdfBytes: Uint8Array | null = null;
let pdfPath: string | null = null;
let docName = "";
let host: Host;
const overwriteConfirmed = new Set<string>();

const selBar = $("sel-bar");
const hlPop = $("hl-pop");
const hlNote = $<HTMLTextAreaElement>("hl-note");
let pending = new Map<number, Rect[]>();
let editing: Highlight | null = null;

export async function updateTitle(name?: string) {
  if (name !== undefined) docName = name;
  if (docName) await getCurrentWindow().setTitle(`${dirty ? "• " : ""}${docName} – Open Page`);
}
export function setDirty(d: boolean) {
  dirty = d;
  void updateTitle();
}
export function markSaved() { dirty = false; }

/** Appelé à chaque ouverture d'un PDF. */
export function resetForDocument(bytes: Uint8Array, path: string, saved: Highlight[] = [], ink: Stroke[] = [], signed: Signature[] = [], texts: TextBox[] = []) {
  pdfBytes = bytes;
  pdfPath = path;
  highlights = saved;
  resetStrokes(ink);
  resetSignatures(signed);
  resetTextBoxes(texts);
  resetForms();
  dirty = false;
  hideEditors();
}

/** Convertit les surlignages relus dans le PDF vers l'espace d'affichage. */
export async function fromStored(doc: PDFDocumentProxy, found: Stored[]): Promise<{ marks: Highlight[]; ink: Stroke[]; signed: Signature[]; texts: TextBox[] }> {
  const marks: Highlight[] = [];
  const ink: Stroke[] = [];
  const signed: Signature[] = [];
  const texts: TextBox[] = [];
  for (const f of found) {
    const vp = (await doc.getPage(f.page)).getViewport({ scale: 1 });
    if (f.kind === "signature") {
      const [bl, br, tl] = [0, 2, 4].map((i) => vp.convertToViewportPoint(f.corners[i], f.corners[i + 1]) as number[]);
      signed.push({ id: crypto.randomUUID(), page: f.page, x: tl[0], y: tl[1], w: Math.hypot(br[0] - bl[0], br[1] - bl[1]), h: Math.hypot(tl[0] - bl[0], tl[1] - bl[1]), png: f.png });
      continue;
    }
    if (f.kind === "text") {
      const [x, y] = vp.convertToViewportPoint(f.topLeft[0], f.topLeft[1]) as number[];
      texts.push({ id: crypto.randomUUID(), page: f.page, x, y, size: f.size, color: f.color, text: f.text });
      continue;
    }
    if (f.kind === "ink") {
      for (const path of f.paths) {
        const points: [number, number][] = [];
        for (let i = 0; i + 2 <= path.length; i += 2) points.push(vp.convertToViewportPoint(path[i], path[i + 1]) as [number, number]);
        ink.push({ id: crypto.randomUUID(), page: f.page, points, color: f.color, width: f.width });
      }
      continue;
    }
    const rects: Rect[] = [];
    for (let i = 0; i + 8 <= f.quad.length; i += 8) {
      const pts = [0, 2, 4, 6].map((j) => vp.convertToViewportPoint(f.quad[i + j], f.quad[i + j + 1]) as number[]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      rects.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    }
    marks.push({ id: crypto.randomUUID(), page: f.page, rects, color: f.color, note: f.note });
  }
  return { marks, ink, signed, texts };
}

export function hideEditors() {
  selBar.hidden = true;
  hlPop.hidden = true;
  editing = null;
}

function makeSwatches(into: HTMLElement, current: string | null, pick: (c: string) => void) {
  into.replaceChildren(
    ...COLORS.map((c) => {
      const b = document.createElement("button");
      b.className = "swatch" + (c === current ? " on" : "");
      b.style.background = c;
      b.title = "Couleur";
      b.addEventListener("click", () => pick(c));
      return b;
    }),
  );
}

/** Couche de surlignage d'une page (à insérer entre le canevas et la couche de texte). */
export function makeHlLayer(page: number): HTMLElement {
  const scale = host.getScale();
  const layer = document.createElement("div");
  layer.className = "hl-layer";
  for (const h of highlights) {
    if (h.page !== page) continue;
    for (const r of h.rects) {
      const d = document.createElement("div");
      d.className = "hl" + (h.note.trim() ? " note" : "");
      d.style.cssText = `left:${r.x * scale}px;top:${r.y * scale}px;width:${r.w * scale}px;height:${r.h * scale}px;background:${h.color}`;
      layer.appendChild(d);
    }
    const last = h.rects[h.rects.length - 1];
    if (h.note.trim() && last) {
      const m = document.createElement("div");
      m.className = "note-mark";
      m.dataset.hl = h.id;
      m.title = h.note;
      m.textContent = "✎";
      m.style.cssText = `left:${(last.x + last.w) * scale}px;top:${last.y * scale}px;background:${h.color}`;
      layer.appendChild(m);
    }
  }
  return layer;
}

function rectsFromSelection(range: Range): Map<number, Rect[]> {
  const scale = host.getScale();
  const pages = host.pageEls();
  const out = new Map<number, Rect[]>();
  const seen = new Set<string>();
  for (const cr of Array.from(range.getClientRects())) {
    if (cr.width < 1 || cr.height < 1) continue;
    const cx = cr.left + cr.width / 2;
    const cy = cr.top + cr.height / 2;
    const pg = pages.find(({ el }) => {
      const pr = el.getBoundingClientRect();
      return cx >= pr.left && cx <= pr.right && cy >= pr.top && cy <= pr.bottom;
    });
    if (!pg) continue;
    const pr = pg.el.getBoundingClientRect();
    if (cr.width * cr.height > pr.width * pr.height * 0.25) continue; // boîte de conteneur, pas du texte
    const r: Rect = { x: (cr.left - pr.left) / scale, y: (cr.top - pr.top) / scale, w: cr.width / scale, h: cr.height / scale };
    const key = [pg.index, r.x, r.y, r.w, r.h].map((n) => Math.round(Number(n))).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    let arr = out.get(pg.index);
    if (!arr) out.set(pg.index, (arr = []));
    arr.push(r);
  }
  return out;
}

function onSelectionEnd() {
  const sel = window.getSelection();
  if (!host.getPdf() || !sel || sel.isCollapsed || !sel.rangeCount) { selBar.hidden = true; return; }
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el?.closest("#pages")) { selBar.hidden = true; return; }
  pending = rectsFromSelection(range);
  if (!pending.size) { selBar.hidden = true; return; }
  const all = range.getClientRects();
  const end = all[all.length - 1];
  hlPop.hidden = true;
  const sw = document.createElement("span");
  sw.style.display = "flex";
  sw.style.gap = "6px";
  makeSwatches(sw, null, (c) => addHighlight(c, false));
  const note = document.createElement("button");
  note.className = "note-btn";
  note.textContent = "+ Note";
  note.addEventListener("click", () => addHighlight(COLORS[0], true));
  selBar.replaceChildren(sw, note);
  selBar.hidden = false;
  selBar.style.left = `${Math.max(8, Math.min(window.innerWidth - 220, end.right - 100))}px`;
  selBar.style.top = `${Math.min(window.innerHeight - 50, end.bottom + 8)}px`;
}

function addHighlight(color: string, withNote: boolean) {
  const created: Highlight[] = [];
  for (const [page, rects] of pending) created.push({ id: crypto.randomUUID(), page, rects, color, note: "" });
  pending = new Map();
  if (!created.length) return;
  highlights.push(...created);
  window.getSelection()?.removeAllRanges();
  selBar.hidden = true;
  setDirty(true);
  host.redraw();
  if (withNote) {
    const first = created[0];
    const r = first.rects[0];
    const pr = host.getPageEl(first.page)?.getBoundingClientRect();
    if (pr) {
      const s = host.getScale();
      openEditor(first, pr.left + r.x * s, pr.top + (r.y + r.h) * s + 6);
    }
  }
}

function openEditor(h: Highlight, x: number, y: number) {
  editing = h;
  selBar.hidden = true;
  hlNote.value = h.note;
  const refresh = () =>
    makeSwatches($("hl-colors"), h.color, (c) => { h.color = c; setDirty(true); host.redraw(); refresh(); });
  refresh();
  hlPop.hidden = false;
  hlPop.style.left = `${Math.max(8, Math.min(window.innerWidth - 256, x))}px`;
  hlPop.style.top = `${Math.max(8, Math.min(window.innerHeight - 160, y))}px`;
  hlNote.focus();
}

/** Le PDF avec tout ce qui a été ajouté à l'écran. */
async function annotatedBytes(doc: PDFDocumentProxy, bytes: Uint8Array) {
  const vps = new Map<number, ReturnType<PDFPageProxy["getViewport"]>>();
  for (const n of new Set([...highlights, ...strokes, ...signatures, ...textBoxes].map((h) => h.page))) vps.set(n, (await doc.getPage(n)).getViewport({ scale: 1 }));
  return writeHighlights(bytes, highlights, (p, x, y) => vps.get(p)!.convertToPdfPoint(x, y) as [number, number], strokes, signatures, textBoxes, fieldChanges);
}

/** Pour l'écran « Pages » : le document ouvert tel qu'il serait enregistré. */
export async function currentDocument() {
  const doc = host.getPdf();
  if (!doc || !pdfBytes || !pdfPath) return null;
  return { bytes: await annotatedBytes(doc, pdfBytes), path: pdfPath };
}

export async function saveDoc(asCopy: boolean) {
  const doc = host.getPdf();
  if (!doc || !pdfBytes || !pdfPath) return;
  if (!asCopy && !dirty && !highlights.length && !strokes.length && !signatures.length && !textBoxes.length) { host.showError("Aucune annotation à enregistrer."); return; }
  let target = pdfPath;
  if (asCopy) {
    const sep = pdfPath.includes("\\") ? "\\" : "/";
    const dir = pdfPath.slice(0, pdfPath.lastIndexOf(sep));
    const base = host.fileName(pdfPath).replace(/\.pdf$/i, "");
    const picked = await save({ defaultPath: `${dir}${sep}${base} (annoté).pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (!picked) return;
    target = picked;
  } else if (!overwriteConfirmed.has(pdfPath)) {
    const ok = await ask("Enregistrer remplace le fichier d'origine par la version annotée. Continuer ?", {
      title: "Open Page", kind: "warning", okLabel: "Remplacer", cancelLabel: "Annuler",
    });
    if (!ok) return;
    overwriteConfirmed.add(pdfPath);
  }
  try {
    const out = await annotatedBytes(doc, pdfBytes);
    await invoke("write_file", out, { headers: { path: encodeURIComponent(target) } });
    dirty = false;
    await host.open(target, true); // recharge : les annotations sont désormais dans le PDF
  } catch (e) {
    host.showError(`Enregistrement impossible : ${String((e as Error)?.message ?? e)}`);
  }
}

export function initAnnotate(h: Host) {
  host = h;
  hlNote.addEventListener("input", () => {
    if (!editing) return;
    editing.note = hlNote.value;
    setDirty(true);
    host.redraw();
  });
  $("hl-del").addEventListener("click", () => {
    if (!editing) return;
    highlights = highlights.filter((x) => x !== editing);
    hideEditors();
    setDirty(true);
    host.redraw();
  });
  host.viewer.addEventListener("pointerup", (e) => {
    if (drawing || typing || (e.target as Element).closest?.(".sig, .textbox, .form-field")) return;
    window.setTimeout(() => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) { onSelectionEnd(); return; }
      // Simple clic sur un surlignage existant : on l'édite.
      const pageEl = (e.target as Element).closest?.(".page") as HTMLElement | null;
      if (!pageEl || !host.getPdf()) return;
      const pr = pageEl.getBoundingClientRect();
      const s = host.getScale();
      const px = (e.clientX - pr.left) / s;
      const py = (e.clientY - pr.top) / s;
      const n = Number(pageEl.dataset.page);
      const mark = (e.target as Element).closest(".note-mark") as HTMLElement | null;
      const hit = highlights.find((x) => x.id === mark?.dataset.hl) ?? highlights.find((x) => x.page === n && x.rects.some((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h));
      if (hit) openEditor(hit, e.clientX, e.clientY + 10);
    }, 0);
  });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Element;
    if (!t.closest("#sel-bar")) selBar.hidden = true;
    if (!t.closest("#hl-pop")) hlPop.hidden = true;
  });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") hideEditors(); });
  $("btn-save").addEventListener("click", () => void saveDoc(false));
  $("btn-saveas").addEventListener("click", () => void saveDoc(true));
}
