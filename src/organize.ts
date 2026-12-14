// Écran « Pages » : vignettes à réorganiser, pivoter, supprimer ; ajout d'un autre PDF et extraction.
import { invoke } from "@tauri-apps/api/core";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { assemble, type PageItem } from "./pages";

export interface OrganizeHost {
  /** Le document ouvert, annotations en cours comprises. */
  current(): Promise<{ bytes: Uint8Array; path: string } | null>;
  /** Le document a été réécrit : on l'ouvre. */
  saved(path: string): Promise<void>;
  showError(msg: string): void;
}

interface Item extends PageItem { el: HTMLElement; rendered: number | null }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const THUMB = 130;

let host: OrganizeHost;
let sources: Uint8Array[] = [];
let tasks: PDFDocumentLoadingTask[] = [];
let docs: PDFDocumentProxy[] = [];
let items: Item[] = [];
let path = "";
let changed = false;
let selected = new Set<Item>();
let lastClicked: Item | null = null;
let observer: IntersectionObserver | null = null;
let busy = false;

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const message = (e: unknown) => String((e as Error)?.message ?? e);

async function addSource(bytes: Uint8Array) {
  const task = pdfjs.getDocument({ data: bytes.slice(), cMapUrl: "/cmaps/", cMapPacked: true, standardFontDataUrl: "/standard_fonts/" });
  const doc = await task.promise;
  const source = sources.length;
  sources.push(bytes);
  tasks.push(task);
  docs.push(doc);
  for (let page = 0; page < doc.numPages; page++) items.push(makeItem(source, page));
}

function makeItem(source: number, page: number): Item {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "thumb";
  const item: Item = { source, page, rotate: 0, el, rendered: null };
  const sheet = document.createElement("span");
  sheet.className = "thumb-sheet";
  el.append(sheet, Object.assign(document.createElement("span"), { className: "thumb-label" }));
  el.addEventListener("pointerdown", (e) => press(e, item));
  // Clavier : Entrée ou espace sélectionnent (la souris passe par pointerdown).
  el.addEventListener("click", (e) => { if (e.detail === 0) select(item, e); });
  return item;
}

async function draw(item: Item) {
  if (item.rendered === item.rotate) return;
  item.rendered = item.rotate;
  const page = await docs[item.source]?.getPage(item.page + 1);
  if (!page) return;
  const rotation = (page.rotate + item.rotate) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  const scale = THUMB / Math.max(base.width, base.height);
  const viewport = page.getViewport({ scale: scale * 2, rotation });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${base.width * scale}px`;
  canvas.style.height = `${base.height * scale}px`;
  await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise.catch(() => undefined);
  if (item.rendered === item.rotate) item.el.querySelector(".thumb-sheet")!.replaceChildren(canvas);
}

function refresh() {
  const grid = $("organize-grid");
  items.forEach((item, i) => {
    item.el.classList.toggle("selected", selected.has(item));
    item.el.setAttribute("aria-pressed", String(selected.has(item)));
    item.el.querySelector(".thumb-label")!.textContent = item.source ? `${i + 1} · ${fileName(item.el.dataset.file ?? "")}` : String(i + 1);
    item.el.dataset.index = String(i);
  });
  // On ne déplace que ce qui a changé de place : le défilement et le focus restent.
  items.forEach((item, i) => { if (grid.children[i] !== item.el) grid.insertBefore(item.el, grid.children[i] ?? null); });
  while (grid.children.length > items.length) grid.lastElementChild!.remove();
  items.forEach((item) => {
    observer?.unobserve(item.el);
    observer?.observe(item.el);
  });
  const n = selected.size;
  $("organize-count").textContent = `${items.length} page${items.length > 1 ? "s" : ""}${n ? ` · ${n} sélectionnée${n > 1 ? "s" : ""}` : ""}`;
  for (const id of ["organize-left", "organize-right", "organize-extract"]) $<HTMLButtonElement>(id).disabled = !n;
  $<HTMLButtonElement>("organize-delete").disabled = !n || n === items.length;
  $<HTMLButtonElement>("organize-save").disabled = !changed;
  $<HTMLButtonElement>("organize-saveas").disabled = !changed;
}

function select(item: Item, e: MouseEvent) {
  if (e.shiftKey && lastClicked && items.includes(lastClicked)) {
    const [a, b] = [items.indexOf(lastClicked), items.indexOf(item)].sort((x, y) => x - y);
    for (const it of items.slice(a, b + 1)) selected.add(it);
  } else if (e.ctrlKey || e.metaKey) {
    if (!selected.delete(item)) selected.add(item);
    lastClicked = item;
  } else {
    const only = selected.size === 1 && selected.has(item);
    selected = new Set(only ? [] : [item]);
    lastClicked = item;
  }
  refresh();
}

/** Clic pour sélectionner, glissement pour déplacer. (Le glisser-déposer HTML est désactivé par Tauri.) */
function press(e: PointerEvent, item: Item) {
  if (e.button !== 0) return;
  e.preventDefault();
  item.el.focus({ preventScroll: true });
  const grid = $("organize-grid");
  let dragging = false;
  let drop: { item: Item; after: boolean } | null = null;
  const mark = () => {
    grid.querySelectorAll(".before, .after").forEach((el) => el.classList.remove("before", "after"));
    drop?.item.el.classList.add(drop.after ? "after" : "before");
  };
  const move = (ev: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
      dragging = true;
      if (!selected.has(item)) { selected = new Set([item]); refresh(); }
      grid.classList.add("moving");
    }
    const box = grid.getBoundingClientRect();
    if (ev.clientY > box.bottom - 40) grid.scrollTop += 14;
    else if (ev.clientY < box.top + 40) grid.scrollTop -= 14;
    const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>(".thumb");
    const over = under ? items[Number(under.dataset.index)] : undefined;
    if (over) {
      const r = over.el.getBoundingClientRect();
      drop = { item: over, after: ev.clientX > r.left + r.width / 2 };
      mark();
    }
  };
  const end = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    grid.classList.remove("moving");
    if (!dragging) { if (ev.type === "pointerup") select(item, e); return; }
    if (drop && ev.type === "pointerup") moveSelection(items.indexOf(drop.item) + (drop.after ? 1 : 0));
    drop = null;
    mark();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

/** Place les pages sélectionnées, dans leur ordre, à la position donnée. */
function moveSelection(to: number) {
  const moved = items.filter((i) => selected.has(i));
  const at = to - items.slice(0, to).filter((i) => selected.has(i)).length;
  const next = items.filter((i) => !selected.has(i));
  next.splice(at, 0, ...moved);
  if (next.every((it, i) => it === items[i])) return;
  items = next;
  changed = true;
  refresh();
}

function rotate(by: number) {
  for (const item of selected) item.rotate = (item.rotate + by + 360) % 360;
  changed = true;
  refresh();
}

function removeSelection() {
  if (!selected.size || selected.size === items.length) return;
  items = items.filter((i) => !selected.has(i));
  selected = new Set();
  changed = true;
  refresh();
}

/** Lance une action longue (lecture, écriture) sans qu'on puisse en lancer deux. */
async function run(label: string, action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  const status = $("organize-status");
  status.textContent = label;
  try {
    await action();
    status.textContent = "";
  } catch (e) {
    status.textContent = `Impossible : ${message(e)}`;
  } finally {
    busy = false;
  }
}

const write = (target: string, bytes: Uint8Array) => invoke("write_file", bytes, { headers: { path: encodeURIComponent(target) } });

async function addFiles() {
  const picked = await open({ multiple: true, directory: false, filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!picked) return;
  for (const file of [picked].flat()) {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_file", { path: file }));
    // Échoue tout de suite (PDF protégé ou abîmé) plutôt qu'au moment d'enregistrer.
    await assemble([bytes], [{ source: 0, page: 0, rotate: 0 }]).catch(() => { throw new Error(`${fileName(file)} est protégé ou illisible.`); });
    const from = items.length;
    await addSource(bytes);
    for (const item of items.slice(from)) item.el.dataset.file = file;
    changed = true;
  }
  refresh();
}

/** Chemin proposé à côté du fichier d'origine. */
function suggestion(suffix: string) {
  return path.replace(/\.pdf$/i, "") + ` (${suffix}).pdf`;
}

async function extract() {
  const part = items.filter((i) => selected.has(i));
  if (!part.length) return;
  const target = await save({ defaultPath: suggestion("extrait"), filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!target) return;
  if (target === path) throw new Error("choisis un autre nom que le fichier ouvert.");
  await write(target, await assemble(sources, part));
  $("organize-count").textContent = `${part.length} page${part.length > 1 ? "s" : ""} extraite${part.length > 1 ? "s" : ""} dans ${fileName(target)}`;
}

async function apply(asCopy: boolean) {
  let target = path;
  if (asCopy) {
    const picked = await save({ defaultPath: suggestion("réorganisé"), filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (!picked) return;
    target = picked;
  } else {
    const removed = docs[0].numPages - items.filter((i) => i.source === 0).length;
    const loss = removed ? ` ${removed} page${removed > 1 ? "s seront supprimées" : " sera supprimée"} du fichier.` : "";
    const ok = await ask(`Enregistrer remplace le fichier d'origine.${loss} Continuer ?`, { title: "Open Page", kind: "warning", okLabel: "Remplacer", cancelLabel: "Annuler" });
    if (!ok) return;
  }
  await write(target, await assemble(sources, items));
  close();
  await host.saved(target);
}

function close() {
  observer?.disconnect();
  for (const task of tasks) void task.destroy();
  sources = [];
  tasks = [];
  docs = [];
  items = [];
  selected = new Set();
  $("organize-grid").replaceChildren();
  $<HTMLDialogElement>("organize").close();
}

async function cancel() {
  if (busy) return;
  if (changed && !(await ask("Abandonner les changements sur les pages ?", { title: "Open Page", kind: "warning", okLabel: "Abandonner", cancelLabel: "Continuer" }))) return;
  close();
}

async function start() {
  try {
    const current = await host.current();
    if (!current) return;
    path = current.path;
    changed = false;
    lastClicked = null;
    $("organize-status").textContent = "";
    const dialog = $<HTMLDialogElement>("organize");
    dialog.showModal();
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const item = items[Number((entry.target as HTMLElement).dataset.index)];
        if (entry.isIntersecting && item) void draw(item);
      }
    }, { root: $("organize-grid"), rootMargin: "300px" });
    await addSource(current.bytes);
    refresh();
  } catch (e) {
    close();
    host.showError(`Impossible de modifier les pages : ${message(e)}`);
  }
}

export function initOrganize(h: OrganizeHost) {
  host = h;
  const dialog = $<HTMLDialogElement>("organize");
  $("btn-pages").addEventListener("click", () => void start());
  $("organize-left").addEventListener("click", () => rotate(-90));
  $("organize-right").addEventListener("click", () => rotate(90));
  $("organize-delete").addEventListener("click", removeSelection);
  $("organize-add").addEventListener("click", () => void run("Ajout…", addFiles));
  $("organize-extract").addEventListener("click", () => void run("Extraction…", extract));
  $("organize-save").addEventListener("click", () => void run("Enregistrement…", () => apply(false)));
  $("organize-saveas").addEventListener("click", () => void run("Enregistrement…", () => apply(true)));
  $("organize-cancel").addEventListener("click", () => void cancel());
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); void cancel(); });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Delete") { e.preventDefault(); removeSelection(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") { e.preventDefault(); selected = new Set(items); refresh(); }
  });
}
