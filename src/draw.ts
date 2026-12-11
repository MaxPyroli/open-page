// Dessin à main levée : crayon, gomme, annulation. Les traits sont écrits dans le PDF par highlights.ts.
import { COLORS } from "./highlights";

export interface Stroke {
  id: string;
  page: number; // 1-based
  points: [number, number][]; // unités de page à l'échelle 1, origine en haut à gauche
  color: string;
  width: number; // en points
}

export interface DrawHost {
  viewer: HTMLElement;
  getScale(): number;
  pageEls(): { index: number; el: HTMLElement }[];
  markDirty(): void;
}

const INK_COLORS = ["#1c1e22", "#e5373b", "#1f6feb", "#1a9c4b", COLORS[0]];
const WIDTHS = [{ w: 1.5, label: "Fin" }, { w: 3, label: "Moyen" }, { w: 8, label: "Épais" }];
const SVG = "http://www.w3.org/2000/svg";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export let strokes: Stroke[] = [];
export let drawing = false;
let color = INK_COLORS[1];
let width = WIDTHS[1].w;
let erasing = false;
let host: DrawHost;
/** Une entrée par geste : la fonction qui le défait. */
let history: (() => void)[] = [];

export function resetStrokes(saved: Stroke[] = []) {
  strokes = saved;
  history = [];
}

function polyline(s: Stroke, scale: number): SVGPolylineElement {
  const line = document.createElementNS(SVG, "polyline");
  setPoints(line, s, scale);
  line.setAttribute("stroke", s.color);
  line.setAttribute("stroke-width", String(s.width * scale));
  return line;
}

function setPoints(line: SVGPolylineElement, s: Stroke, scale: number) {
  // Un point seul est doublé pour rester visible.
  const pts = s.points.length === 1 ? [s.points[0], s.points[0]] : s.points;
  line.setAttribute("points", pts.map(([x, y]) => `${x * scale},${y * scale}`).join(" "));
}

export function makeInkLayer(page: number): SVGSVGElement {
  const layer = document.createElementNS(SVG, "svg");
  layer.classList.add("ink-layer");
  const scale = host.getScale();
  for (const s of strokes) if (s.page === page) layer.appendChild(polyline(s, scale));
  return layer;
}

export function redrawInk() {
  for (const { index, el } of host.pageEls()) {
    const old = el.querySelector(".ink-layer");
    if (old) old.replaceWith(makeInkLayer(index));
    else if (el.firstChild && strokes.some((s) => s.page === index)) el.appendChild(makeInkLayer(index));
  }
}

export function undo() {
  const step = history.pop();
  if (!step) return;
  step();
  host.markDirty();
  redrawInk();
}

export function setDrawing(on: boolean) {
  drawing = on;
  document.body.classList.toggle("drawing", on);
  $("draw-bar").hidden = !on;
  $("btn-draw").setAttribute("aria-pressed", String(on));
  if (on) window.getSelection()?.removeAllRanges();
}

function renderBar() {
  const button = (cls: string, on: boolean, title: string, click: () => void, text = "") => {
    const b = document.createElement("button");
    b.className = cls;
    b.title = title;
    b.textContent = text;
    b.setAttribute("aria-pressed", String(on));
    b.addEventListener("click", () => { click(); renderBar(); });
    return b;
  };
  const swatches = INK_COLORS.map((c) => {
    const b = button("swatch" + (!erasing && c === color ? " on" : ""), !erasing && c === color, "Couleur", () => { color = c; erasing = false; });
    b.style.background = c;
    return b;
  });
  const widths = WIDTHS.map((x) => button("tool", x.w === width, "Épaisseur du trait", () => { width = x.w; erasing = false; }, x.label));
  const sep = () => Object.assign(document.createElement("span"), { className: "sep" });
  $("draw-bar").replaceChildren(
    ...swatches, sep(), ...widths, sep(),
    button("tool", erasing, "Effacer un trait en passant dessus", () => { erasing = !erasing; }, "Gomme"),
    button("tool", false, "Annuler (Ctrl+Z)", undo, "Annuler"),
  );
}

/** Distance d'un point au segment [a, b]. */
function distance(px: number, py: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len)) : 0;
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}

function eraseAt(page: number, x: number, y: number) {
  const reach = 6 / host.getScale();
  const hit = strokes.filter((s) => s.page === page && s.points.some((p, i) => distance(x, y, p, s.points[i + 1] ?? p) <= reach + s.width / 2));
  if (!hit.length) return;
  strokes = strokes.filter((s) => !hit.includes(s));
  history.push(() => strokes.push(...hit));
  host.markDirty();
  redrawInk();
}

export function initDraw(h: DrawHost) {
  host = h;
  renderBar();
  $("btn-draw").addEventListener("click", () => setDrawing(!drawing));

  host.viewer.addEventListener("pointerdown", (e) => {
    const el = (e.target as Element).closest?.(".page") as HTMLElement | null;
    if (!drawing || !el || e.button !== 0) return;
    e.preventDefault();
    const page = Number(el.dataset.page);
    const at = (ev: PointerEvent): [number, number] => {
      const r = el.getBoundingClientRect();
      const s = host.getScale();
      return [(ev.clientX - r.left) / s, (ev.clientY - r.top) / s];
    };
    let move: (ev: PointerEvent) => void;
    if (erasing) {
      let last = at(e);
      eraseAt(page, ...last);
      move = (ev) => {
        // Un geste rapide saute des pixels : on gomme tout le trajet, pas seulement les positions reçues.
        const next = at(ev);
        const steps = Math.max(1, Math.ceil((Math.hypot(next[0] - last[0], next[1] - last[1]) * host.getScale()) / 4));
        for (let i = 1; i <= steps; i++) eraseAt(page, last[0] + ((next[0] - last[0]) * i) / steps, last[1] + ((next[1] - last[1]) * i) / steps);
        last = next;
      };
    } else {
      const stroke: Stroke = { id: crypto.randomUUID(), page, points: [at(e)], color, width };
      strokes.push(stroke);
      history.push(() => { strokes = strokes.filter((s) => s !== stroke); });
      host.markDirty();
      redrawInk();
      move = (ev) => {
        stroke.points.push(at(ev));
        const line = el.querySelector<SVGPolylineElement>(".ink-layer polyline:last-child");
        if (line) setPoints(line, stroke, host.getScale());
      };
    }
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });

  window.addEventListener("keydown", (e) => {
    if (!drawing) return;
    if (e.key === "Escape") setDrawing(false);
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !(e.target as Element).closest?.("input, textarea")) {
      e.preventDefault();
      undo();
    }
  });
}
