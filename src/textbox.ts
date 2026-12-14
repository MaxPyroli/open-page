// Texte libre posé n'importe où sur la page (formulaires scannés, feuilles à pointillés).
// Écrit dans le PDF par highlights.ts.

export interface TextBox {
  id: string;
  page: number; // 1-based
  x: number; // coin haut-gauche, unités de page à l'échelle 1
  y: number;
  text: string;
  size: number; // en points
  color: string;
}

export interface TextHost {
  viewer: HTMLElement;
  getScale(): number;
  pageEls(): { index: number; el: HTMLElement }[];
  markDirty(): void;
  /** Appelé quand on passe en mode texte (pour quitter le mode dessin). */
  beforeAdd(): void;
}

const TEXT_COLORS = ["#1c1e22", "#1a3fb0", "#e5373b"];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export let textBoxes: TextBox[] = [];
export let typing = false; // mode « poser un texte »
let size = 12;
let color = TEXT_COLORS[0];
let active: TextBox | null = null;
let host: TextHost;

export function resetTextBoxes(saved: TextBox[] = []) {
  textBoxes = saved;
  active = null;
}

export function setTyping(on: boolean) {
  typing = on;
  if (on) host.beforeAdd();
  document.body.classList.toggle("typing", on);
  $("btn-text").setAttribute("aria-pressed", String(on));
  renderBar();
}

/** Ajuste la zone de saisie à son contenu. */
function fit(area: HTMLTextAreaElement) {
  area.style.width = area.style.height = "0px";
  area.style.width = `${area.scrollWidth + 4}px`;
  area.style.height = `${area.scrollHeight}px`;
}

function remove(box: TextBox) {
  textBoxes = textBoxes.filter((b) => b !== box);
  if (active === box) active = null;
  redrawTextBoxes();
  renderBar();
}

function element(box: TextBox): HTMLElement {
  const k = host.getScale();
  const el = document.createElement("div");
  el.className = "textbox";
  el.dataset.text = box.id;
  el.style.cssText = `left:${box.x * k}px;top:${box.y * k}px`;
  const area = document.createElement("textarea");
  area.value = box.text;
  area.wrap = "off";
  area.spellcheck = false;
  area.placeholder = "Texte";
  area.style.fontSize = `${box.size * k}px`;
  area.style.color = box.color;
  const move = document.createElement("span");
  move.className = "textbox-move";
  move.title = "Déplacer";
  move.textContent = "✥";
  const del = document.createElement("button");
  del.className = "textbox-del";
  del.title = "Supprimer";
  del.textContent = "×";
  // pointerdown : avant que la zone de saisie perde le focus.
  del.addEventListener("pointerdown", (e) => { e.preventDefault(); remove(box); host.markDirty(); });
  area.addEventListener("focus", () => { active = box; size = box.size; color = box.color; renderBar(); });
  area.addEventListener("input", () => { box.text = area.value; fit(area); host.markDirty(); });
  area.addEventListener("blur", () => {
    window.setTimeout(() => {
      // Une zone laissée vide disparaît (sauf si le focus y est revenu ou si la page a été redessinée).
      if (!box.text.trim() && area.isConnected && document.activeElement !== area) remove(box);
    }, 150);
  });
  area.addEventListener("keydown", (e) => { if (e.key === "Escape") { area.blur(); setTyping(false); } });
  move.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const page = el.closest(".page") as HTMLElement;
    const scale = host.getScale();
    const from = { x: e.clientX, y: e.clientY, bx: box.x, by: box.y };
    const drag = (ev: PointerEvent) => {
      box.x = Math.max(0, Math.min((page.clientWidth - el.offsetWidth) / scale, from.bx + (ev.clientX - from.x) / scale));
      box.y = Math.max(0, Math.min((page.clientHeight - el.offsetHeight) / scale, from.by + (ev.clientY - from.y) / scale));
      el.style.left = `${box.x * scale}px`;
      el.style.top = `${box.y * scale}px`;
      host.markDirty();
    };
    const end = () => {
      move.removeEventListener("pointermove", drag);
      move.removeEventListener("pointerup", end);
      move.removeEventListener("pointercancel", end);
    };
    move.setPointerCapture(e.pointerId);
    move.addEventListener("pointermove", drag);
    move.addEventListener("pointerup", end);
    move.addEventListener("pointercancel", end);
  });
  el.append(area, move, del);
  return el;
}

export function makeTextLayer(page: number): HTMLElement {
  const layer = document.createElement("div");
  layer.className = "textbox-layer";
  for (const box of textBoxes) if (box.page === page) layer.appendChild(element(box));
  // La taille se mesure une fois la couche dans le document.
  requestAnimationFrame(() => layer.querySelectorAll("textarea").forEach(fit));
  return layer;
}

export function redrawTextBoxes() {
  for (const { index, el } of host.pageEls()) {
    const old = el.querySelector(".textbox-layer");
    if (old) old.replaceWith(makeTextLayer(index));
    else if (el.firstChild && textBoxes.some((b) => b.page === index)) el.appendChild(makeTextLayer(index));
  }
}

/** Applique taille ou couleur à la zone en cours, et les garde pour les suivantes. */
function restyle() {
  if (active && textBoxes.includes(active)) {
    active.size = size;
    active.color = color;
    const area = host.viewer.querySelector<HTMLTextAreaElement>(`.textbox[data-text="${active.id}"] textarea`);
    if (area) {
      area.style.fontSize = `${size * host.getScale()}px`;
      area.style.color = color;
      fit(area);
    }
    host.markDirty();
  }
  renderBar();
}

function renderBar() {
  const bar = $("text-bar");
  bar.hidden = !typing;
  const button = (cls: string, title: string, click: () => void, text = "") => {
    const b = document.createElement("button");
    b.className = cls;
    b.title = title;
    b.textContent = text;
    // Le clic ne doit pas retirer le focus de la zone de texte.
    b.addEventListener("pointerdown", (e) => e.preventDefault());
    b.addEventListener("click", click);
    return b;
  };
  const swatches = TEXT_COLORS.map((c) => {
    const b = button("swatch", "Couleur", () => { color = c; restyle(); });
    b.style.background = c;
    b.setAttribute("aria-pressed", String(c === color));
    return b;
  });
  const label = Object.assign(document.createElement("span"), { className: "muted", textContent: `${size} pt` });
  bar.replaceChildren(
    ...swatches,
    Object.assign(document.createElement("span"), { className: "sep" }),
    button("tool", "Plus petit", () => { size = Math.max(6, size - 1); restyle(); }, "A−"),
    label,
    button("tool", "Plus grand", () => { size = Math.min(48, size + 1); restyle(); }, "A+"),
  );
}

export function initTextBoxes(h: TextHost) {
  host = h;
  $("btn-text").addEventListener("click", () => setTyping(!typing));

  host.viewer.addEventListener("pointerdown", (e) => {
    const target = e.target as Element;
    const page = target.closest?.(".page") as HTMLElement | null;
    if (!typing || !page || e.button !== 0 || target.closest(".textbox, .sig, .form-field")) return;
    e.preventDefault();
    const k = host.getScale();
    const r = page.getBoundingClientRect();
    // Le clic vise le milieu de la première ligne.
    const box: TextBox = { id: crypto.randomUUID(), page: Number(page.dataset.page), x: Math.max(0, (e.clientX - r.left) / k - 2), y: Math.max(0, (e.clientY - r.top) / k - size * 0.6), text: "", size, color };
    // Une zone précédente restée vide ne traîne pas.
    textBoxes = textBoxes.filter((b) => b.text.trim());
    textBoxes.push(box);
    redrawTextBoxes();
    host.viewer.querySelector<HTMLTextAreaElement>(`.textbox[data-text="${box.id}"] textarea`)?.focus({ preventScroll: true });
  });

  window.addEventListener("keydown", (e) => { if (typing && e.key === "Escape") setTyping(false); });
}
