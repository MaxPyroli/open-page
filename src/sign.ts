// Signature visuelle : on la dessine (ou on importe une image) une fois, elle reste sur l'ordinateur,
// puis on la pose sur une page. Elle est écrite dans le PDF par highlights.ts.

export interface Signature {
  id: string;
  page: number; // 1-based
  x: number; // unités de page à l'échelle 1, origine en haut à gauche
  y: number;
  w: number;
  h: number;
  png: string; // data:image/png;base64,…
}

export interface SignHost {
  viewer: HTMLElement;
  getScale(): number;
  pageEls(): { index: number; el: HTMLElement }[];
  markDirty(): void;
  /** Appelé avant de poser la signature (pour quitter le mode dessin). */
  beforePlace(): void;
}

const STORE = "signature";
const INKS = ["#1c1e22", "#1a3fb0"];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export let signatures: Signature[] = [];
let host: SignHost;
let selected: string | null = null;
let ink = INKS[0];
/** Image en cours de préparation dans la boîte de dialogue. */
let hasContent = false;

export function resetSignatures(saved: Signature[] = []) {
  signatures = saved;
  selected = null;
}

function loadStored(): string | null {
  try {
    const v = localStorage.getItem(STORE);
    return v?.startsWith("data:image/png;base64,") ? v : null;
  } catch { return null; }
}

// ---------------------------------------------------------------- sur les pages

function place(el: HTMLElement, s: Signature) {
  const k = host.getScale();
  el.style.cssText = `left:${s.x * k}px;top:${s.y * k}px;width:${s.w * k}px;height:${s.h * k}px`;
}

function remove(id: string) {
  signatures = signatures.filter((s) => s.id !== id);
  selected = null;
  host.markDirty();
  redrawSignatures();
}

function select(id: string | null) {
  selected = id;
  for (const el of host.viewer.querySelectorAll<HTMLElement>(".sig")) el.classList.toggle("selected", el.dataset.sig === id);
}

export function makeSigLayer(page: number): HTMLElement {
  const layer = document.createElement("div");
  layer.className = "sig-layer";
  for (const s of signatures) {
    if (s.page !== page) continue;
    const el = document.createElement("div");
    el.className = "sig" + (s.id === selected ? " selected" : "");
    el.dataset.sig = s.id;
    el.title = "Glisse pour déplacer, tire le coin pour redimensionner";
    place(el, s);
    const img = document.createElement("img");
    img.src = s.png;
    img.alt = "Signature";
    img.draggable = false;
    const del = document.createElement("button");
    del.className = "sig-del";
    del.title = "Retirer (Suppr)";
    del.textContent = "×";
    del.addEventListener("click", () => remove(s.id));
    const grip = document.createElement("span");
    grip.className = "sig-grip";
    el.append(img, del, grip);
    el.addEventListener("pointerdown", (e) => drag(e, el, s));
    layer.appendChild(el);
  }
  return layer;
}

export function redrawSignatures() {
  for (const { index, el } of host.pageEls()) {
    const old = el.querySelector(".sig-layer");
    if (old) old.replaceWith(makeSigLayer(index));
    else if (el.firstChild && signatures.some((s) => s.page === index)) el.appendChild(makeSigLayer(index));
  }
}

/** Déplacement, ou redimensionnement (proportions gardées) depuis le coin. La signature reste dans la page. */
function drag(e: PointerEvent, el: HTMLElement, s: Signature) {
  const target = e.target as Element;
  if (e.button !== 0 || target.closest(".sig-del")) return;
  e.preventDefault();
  e.stopPropagation();
  select(s.id);
  const page = el.closest(".page") as HTMLElement;
  const k = host.getScale();
  const maxW = page.clientWidth / k;
  const maxH = page.clientHeight / k;
  const from = { x: e.clientX, y: e.clientY, s: { ...s } };
  const resize = target.classList.contains("sig-grip");
  const move = (ev: PointerEvent) => {
    const dx = (ev.clientX - from.x) / k;
    const dy = (ev.clientY - from.y) / k;
    if (resize) {
      const ratio = from.s.h / from.s.w;
      s.w = Math.max(30, Math.min(maxW - s.x, (maxH - s.y) / ratio, from.s.w + dx));
      s.h = s.w * ratio;
    } else {
      s.x = Math.max(0, Math.min(maxW - s.w, from.s.x + dx));
      s.y = Math.max(0, Math.min(maxH - s.h, from.s.y + dy));
    }
    place(el, s);
    host.markDirty();
  };
  const end = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

/** Pose la signature au milieu de la partie visible de la page affichée. */
async function addToPage(png: string) {
  const view = host.viewer.getBoundingClientRect();
  const visible = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top));
  };
  const target = host.pageEls().reduce<{ index: number; el: HTMLElement } | null>((best, p) => (!best || visible(p.el) > visible(best.el) ? p : best), null);
  if (!target) return;
  const img = new Image();
  img.src = png;
  await img.decode();
  host.beforePlace();
  const k = host.getScale();
  const r = target.el.getBoundingClientRect();
  const pageW = r.width / k;
  const pageH = r.height / k;
  const ratio = img.naturalHeight / img.naturalWidth;
  const w = Math.min(160, pageW * 0.4, (pageH * 0.25) / ratio);
  const h = w * ratio;
  const cx = (Math.max(r.left, view.left) + Math.min(r.right, view.right)) / 2;
  const cy = (Math.max(r.top, view.top) + Math.min(r.bottom, view.bottom)) / 2;
  const s: Signature = {
    id: crypto.randomUUID(),
    page: target.index,
    x: Math.max(0, Math.min(pageW - w, (cx - r.left) / k - w / 2)),
    y: Math.max(0, Math.min(pageH - h, (cy - r.top) / k - h / 2)),
    w,
    h,
    png,
  };
  signatures.push(s);
  selected = s.id;
  host.markDirty();
  redrawSignatures();
}

// ---------------------------------------------------------------- création

const pad = () => $<HTMLCanvasElement>("sign-pad");

/** Recadre au plus juste les pixels visibles ; null si le dessin est vide. */
function trimmed(source: HTMLCanvasElement): string | null {
  const { width, height } = source;
  const data = source.getContext("2d")!.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")!.drawImage(source, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

/** Image importée (photo, scan) : réduite, et son fond clair rendu transparent. */
async function importImage(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bitmap.width * k));
  c.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const light = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // Au-dessus de 200 : papier (transparent). Entre 150 et 200 : bord du trait, adouci.
    d[i + 3] = Math.round(d[i + 3] * Math.max(0, Math.min(1, (200 - light) / 50)));
  }
  ctx.putImageData(img, 0, 0);
  return trimmed(c);
}

function showStep(stored: string | null) {
  $("sign-saved").hidden = !stored;
  $("sign-new").hidden = Boolean(stored);
  if (stored) $<HTMLImageElement>("sign-preview").src = stored;
}

function clearPad() {
  const c = pad();
  c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
  hasContent = false;
  $<HTMLButtonElement>("sign-use").disabled = true;
}

function initPad() {
  const c = pad();
  const ctx = c.getContext("2d")!;
  c.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    c.setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent): [number, number] => {
      const r = c.getBoundingClientRect();
      return [((ev.clientX - r.left) / r.width) * c.width, ((ev.clientY - r.top) / r.height) * c.height];
    };
    ctx.strokeStyle = ctx.fillStyle = ink;
    ctx.lineWidth = 5;
    ctx.lineCap = ctx.lineJoin = "round";
    let last = at(e);
    ctx.beginPath();
    ctx.arc(last[0], last[1], 2.5, 0, Math.PI * 2);
    ctx.fill();
    hasContent = true;
    $<HTMLButtonElement>("sign-use").disabled = false;
    const move = (ev: PointerEvent) => {
      const next = at(ev);
      ctx.beginPath();
      ctx.moveTo(...last);
      ctx.lineTo(...next);
      ctx.stroke();
      last = next;
    };
    const end = () => {
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", end);
      c.removeEventListener("pointercancel", end);
    };
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
  });
}

function renderInks() {
  $("sign-inks").replaceChildren(
    ...INKS.map((color, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.style.background = color;
      b.title = i ? "Encre bleue" : "Encre noire";
      b.setAttribute("aria-pressed", String(color === ink));
      b.addEventListener("click", () => {
        ink = color;
        // Change aussi la couleur de ce qui est déjà tracé.
        const c = pad();
        const ctx = c.getContext("2d")!;
        ctx.globalCompositeOperation = "source-in";
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.globalCompositeOperation = "source-over";
        renderInks();
      });
      return b;
    }),
  );
}

export function initSign(h: SignHost) {
  host = h;
  const dialog = $<HTMLDialogElement>("sign");
  const file = $<HTMLInputElement>("sign-file");
  const use = (png: string) => {
    try { localStorage.setItem(STORE, png); } catch { /* ignoré : la signature sert quand même cette fois */ }
    dialog.close();
    void addToPage(png);
  };
  initPad();
  renderInks();

  $("btn-sign").addEventListener("click", () => {
    clearPad();
    $("sign-msg").textContent = "";
    showStep(loadStored());
    dialog.showModal();
  });
  $("sign-place").addEventListener("click", () => { const s = loadStored(); if (s) use(s); });
  $("sign-redo").addEventListener("click", () => showStep(null));
  $("sign-forget").addEventListener("click", () => {
    try { localStorage.removeItem(STORE); } catch { /* ignoré */ }
    showStep(null);
  });
  $("sign-clear").addEventListener("click", () => { clearPad(); $("sign-msg").textContent = ""; });
  $("sign-use").addEventListener("click", () => {
    const png = hasContent ? trimmed(pad()) : null;
    if (png) use(png);
  });
  $("sign-import").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const picked = file.files?.[0];
    file.value = "";
    if (!picked) return;
    const png = await importImage(picked).catch(() => null);
    if (png) use(png);
    else $("sign-msg").textContent = "Image illisible, ou aucun trait foncé sur fond clair.";
  });
  for (const id of ["sign-cancel", "sign-cancel-saved"]) $(id).addEventListener("click", () => dialog.close());

  document.addEventListener("pointerdown", (e) => { if (!(e.target as Element).closest(".sig")) select(null); });
  window.addEventListener("keydown", (e) => {
    if (!selected || dialog.open || (e.target as Element).closest?.("input, textarea")) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(selected); }
    else if (e.key === "Escape") select(null);
  });
}
