// Formulaires PDF : des champs HTML posés sur la page, à l'emplacement des champs du PDF.
// Les valeurs modifiées sont écrites dans le fichier par highlights.ts.
import type { PDFPageProxy } from "pdfjs-dist";

/** Valeur d'un champ : texte, nom de l'état coché (« Off » sinon) ou choix d'une liste. */
export interface FieldValue {
  kind: "text" | "button" | "choice";
  value: string | string[];
}

interface Widget {
  name: string;
  kind: FieldValue["kind"];
  /** Coins opposés, en unités de page à l'échelle 1. */
  x: number; y: number; w: number; h: number;
  original: string | string[];
  onValue: string; // cases et boutons radio : état « coché » de ce widget
  radio: boolean;
  options: { value: string; label: string }[];
  multiple: boolean; // liste à choix multiples, ou texte sur plusieurs lignes
  readOnly: boolean;
  maxLength: number;
  fontSize: number; // 0 : ajusté à la hauteur
  align: number;
  password: boolean;
}

export interface FormHost {
  getScale(): number;
  pageEls(): { index: number; el: HTMLElement }[];
  markDirty(): void;
}

/** Champs modifiés depuis l'ouverture, par nom. */
export let fieldChanges = new Map<string, FieldValue>();
const pages = new Map<number, Widget[]>();
let host: FormHost;

export function initForms(h: FormHost) { host = h; }

export function resetForms() {
  fieldChanges = new Map();
  pages.clear();
}

/** Lit les champs d'une page. Renvoie vrai si elle en a. */
export async function loadFields(index: number, page: PDFPageProxy): Promise<boolean> {
  let list = pages.get(index);
  if (!list) {
    const viewport = page.getViewport({ scale: 1 });
    list = [];
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== "Widget" || a.hidden || a.pushButton || !a.fieldName) continue;
      const kind = a.fieldType === "Tx" ? "text" : a.fieldType === "Btn" ? "button" : a.fieldType === "Ch" ? "choice" : null;
      if (!kind) continue;
      const [x1, y1] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]) as number[];
      const [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]) as number[];
      const current = a.fieldValue;
      list.push({
        name: a.fieldName,
        kind,
        x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
        original: kind === "choice" ? [current].flat().filter(Boolean) : kind === "button" ? String([current].flat()[0] ?? "Off") : String([current].flat()[0] ?? ""),
        onValue: String((a.radioButton ? a.buttonValue : a.exportValue) ?? "Yes"),
        radio: Boolean(a.radioButton),
        options: (a.options ?? []).map((o: { exportValue: string; displayValue: string }) => ({ value: o.exportValue, label: o.displayValue })),
        multiple: Boolean(a.multiSelect || a.multiLine),
        readOnly: Boolean(a.readOnly),
        maxLength: a.maxLen || 0,
        fontSize: a.defaultAppearanceData?.fontSize || 0,
        align: a.textAlignment ?? 0,
        password: Boolean(a.password),
      });
    }
    pages.set(index, list);
  }
  return list.length > 0;
}

function set(widget: Widget, value: string | string[]) {
  fieldChanges.set(widget.name, { kind: widget.kind, value });
  host.markDirty();
}

const valueOf = (w: Widget) => fieldChanges.get(w.name)?.value ?? w.original;

/** Recopie les valeurs dans les autres champs affichés qui portent le même nom (boutons radio, rappels). */
function sync(source: HTMLElement) {
  for (const { index, el } of host.pageEls()) {
    const list = pages.get(index) ?? [];
    el.querySelectorAll<HTMLInputElement>(".form-field").forEach((input) => {
      const w = list[Number(input.dataset.field)];
      if (!w || input === source || w.name !== source.dataset.name) return;
      if (w.kind === "button") input.checked = valueOf(w) === w.onValue;
      else if (w.kind === "text") input.value = String(valueOf(w));
    });
  }
}

function control(w: Widget, scale: number): HTMLElement {
  const value = valueOf(w);
  let el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (w.kind === "button") {
    // Toujours une case à cocher : un bouton radio doit pouvoir être synchronisé par son état, pas par son groupe HTML.
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = value === w.onValue;
    box.classList.toggle("radio", w.radio);
    box.addEventListener("change", () => {
      if (w.radio && !box.checked) box.checked = true; // on ne décoche pas un bouton radio en recliquant
      set(w, box.checked ? w.onValue : "Off");
      sync(box);
    });
    el = box;
  } else if (w.kind === "choice") {
    const select = document.createElement("select");
    select.multiple = w.multiple;
    const chosen = [value].flat();
    if (!w.multiple && !chosen.length) select.add(new Option("", "", true, true));
    for (const o of w.options) select.add(new Option(o.label, o.value, false, chosen.includes(o.value)));
    select.addEventListener("change", () => set(w, Array.from(select.selectedOptions, (o) => o.value).filter(Boolean)));
    el = select;
  } else {
    const text = document.createElement(w.multiple ? "textarea" : "input");
    if (text instanceof HTMLInputElement) text.type = w.password ? "password" : "text";
    text.value = String(value);
    if (w.maxLength) text.maxLength = w.maxLength;
    text.spellcheck = false;
    text.addEventListener("input", () => { set(w, text.value); sync(text); });
    el = text;
  }
  const size = w.fontSize || (w.multiple ? 11 : Math.min(14, w.h * 0.65));
  el.className = `form-field ${el.className}`.trim();
  el.dataset.name = w.name;
  el.disabled = w.readOnly;
  el.title = w.name;
  el.style.cssText = `left:${w.x * scale}px;top:${w.y * scale}px;width:${w.w * scale}px;height:${w.h * scale}px;font-size:${size * scale}px;text-align:${["left", "center", "right"][w.align] ?? "left"}`;
  return el;
}

export function makeFormLayer(page: number): HTMLElement {
  const layer = document.createElement("div");
  layer.className = "form-layer";
  const scale = host.getScale();
  (pages.get(page) ?? []).forEach((w, i) => {
    const el = control(w, scale);
    el.dataset.field = String(i);
    layer.appendChild(el);
  });
  return layer;
}
