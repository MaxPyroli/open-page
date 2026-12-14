import type { Stroke } from "./draw";
import type { Signature } from "./sign";
import type { TextBox } from "./textbox";
import type { FieldValue } from "./forms";
import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFName, PDFNumber, PDFOptionList, PDFRadioGroup, PDFRef, PDFString, PDFTextField, StandardFonts, type PDFFont, type PDFImage } from "pdf-lib";

/** Rectangle en unités de page à l'échelle 1, origine en haut à gauche (espace d'affichage). */
export interface Rect { x: number; y: number; w: number; h: number }

export interface Highlight {
  id: string;
  page: number; // 1-based
  rects: Rect[];
  color: string; // "#rrggbb"
  note: string;
}

export const COLORS = ["#ffe44d", "#7ddc6b", "#6ec1ff", "#ff8fc7"];

/** Convertit un point d'affichage (échelle 1) en coordonnées PDF de la page. */
export type ToPdf = (page: number, x: number, y: number) => [number, number];

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Écrit les surlignages comme annotations PDF standard (/Highlight) et renvoie le nouveau PDF. */
export async function writeHighlights(bytes: Uint8Array, list: Highlight[], toPdf: ToPdf, ink: Stroke[] = [], signatures: Signature[] = [], texts: TextBox[] = [], fields: Map<string, FieldValue> = new Map()): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes); // un PDF chiffré est refusé plutôt qu'abîmé
  for (const h of list) {
    const page = doc.getPages()[h.page - 1];
    if (!page || !h.rects.length) continue;
    const quad: number[] = [];
    const xs: number[] = [];
    const ys: number[] = [];
    for (const r of h.rects) {
      // Ordre attendu par les lecteurs : haut-gauche, haut-droite, bas-gauche, bas-droite.
      const pts = [
        toPdf(h.page, r.x, r.y),
        toPdf(h.page, r.x + r.w, r.y),
        toPdf(h.page, r.x, r.y + r.h),
        toPdf(h.page, r.x + r.w, r.y + r.h),
      ];
      for (const [px, py] of pts) { quad.push(px, py); xs.push(px); ys.push(py); }
    }
    const fields: Record<string, unknown> = {
      Type: "Annot",
      Subtype: "Highlight",
      Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      QuadPoints: quad,
      C: rgb(h.color),
      F: 4,
      T: PDFHexString.fromText("Open Page"),
    };
    if (h.note.trim()) fields.Contents = PDFHexString.fromText(h.note);
    const ref = doc.context.register(doc.context.obj(fields as Parameters<typeof doc.context.obj>[0]));
    page.node.addAnnot(ref);
  }
  for (const s of ink) writeStroke(doc, s, toPdf);
  const images = new Map<string, PDFImage>(); // une même signature posée plusieurs fois n'est stockée qu'une fois
  for (const s of signatures) {
    let image = images.get(s.png);
    if (!image) images.set(s.png, (image = await doc.embedPng(s.png)));
    writeSignature(doc, s, image, toPdf);
  }
  const written = texts.filter((t) => t.text.trim());
  if (written.length || fields.size) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const t of written) writeText(doc, t, font, toPdf);
    writeFields(doc, fields, font);
  }
  return doc.save();
}

/** Trait à main levée : annotation /Ink, avec son apparence pour les lecteurs qui n'en génèrent pas. */
function writeStroke(doc: PDFDocument, s: Stroke, toPdf: ToPdf) {
  const page = doc.getPages()[s.page - 1];
  if (!page || !s.points.length) return;
  const pts = (s.points.length === 1 ? [s.points[0], s.points[0]] : s.points).map(([x, y]) => toPdf(s.page, x, y));
  const m = s.width / 2 + 1;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const rect = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m];
  const c = rgb(s.color);
  const path = pts.map(([x, y], i) => `${x.toFixed(2)} ${y.toFixed(2)} ${i ? "l" : "m"}`).join("\n");
  const look = doc.context.flateStream(`${c.join(" ")} RG ${s.width} w 1 J 1 j\n${path}\nS`, { Type: "XObject", Subtype: "Form", BBox: rect, Resources: {} });
  const ref = doc.context.register(doc.context.obj({
    Type: "Annot",
    Subtype: "Ink",
    Rect: rect,
    InkList: [pts.flat()],
    C: c,
    BS: { W: s.width },
    F: 4,
    T: PDFHexString.fromText("Open Page"),
    AP: { N: doc.context.register(look) },
  }));
  page.node.addAnnot(ref);
}

/** Signature : annotation /Stamp dont l'apparence dessine l'image. L'image d'origine est jointe pour la relire. */
function writeSignature(doc: PDFDocument, s: Signature, image: PDFImage, toPdf: ToPdf) {
  const page = doc.getPages()[s.page - 1];
  if (!page) return;
  // Coins bas-gauche, bas-droit et haut-gauche : ils suffisent, même sur une page pivotée.
  const [bl, br, tl] = [toPdf(s.page, s.x, s.y + s.h), toPdf(s.page, s.x + s.w, s.y + s.h), toPdf(s.page, s.x, s.y)];
  const tr = [br[0] + tl[0] - bl[0], br[1] + tl[1] - bl[1]];
  const xs = [bl[0], br[0], tl[0], tr[0]];
  const ys = [bl[1], br[1], tl[1], tr[1]];
  const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const matrix = [br[0] - bl[0], br[1] - bl[1], tl[0] - bl[0], tl[1] - bl[1], bl[0], bl[1]];
  const look = doc.context.flateStream(`q ${matrix.map((n) => n.toFixed(3)).join(" ")} cm /Sig Do Q`, { Type: "XObject", Subtype: "Form", BBox: rect, Resources: { XObject: { Sig: image.ref } } });
  const ref = doc.context.register(doc.context.obj({
    Type: "Annot",
    Subtype: "Stamp",
    Rect: rect,
    F: 4,
    T: PDFHexString.fromText("Open Page"),
    AP: { N: doc.context.register(look) },
    OPCorners: [...bl, ...br, ...tl],
    OPImage: PDFString.of(s.png),
  }));
  page.node.addAnnot(ref);
}

/** La police standard des PDF couvre le français et les langues d'Europe de l'Ouest, pas les emojis. */
function checkText(font: PDFFont, text: string) {
  for (const c of text) {
    if (c === "\n" || c === "\r") continue;
    try { font.encodeText(c); } catch { throw new Error(`le caractère « ${c} » ne peut pas être écrit dans le PDF.`); }
  }
}

/** Texte libre : annotation /FreeText avec son apparence. */
function writeText(doc: PDFDocument, t: TextBox, font: PDFFont, toPdf: ToPdf) {
  const page = doc.getPages()[t.page - 1];
  if (!page) return;
  const text = t.text.replace(/\t/g, "    ").replace(/\r/g, "").trimEnd();
  checkText(font, text);
  const lines = text.split("\n");
  const w = Math.max(...lines.map((l) => font.widthOfTextAtSize(l, t.size))) + 4;
  const h = lines.length * t.size * 1.2 + 2;
  // Repère local de la zone (origine en bas à gauche), valable aussi sur une page pivotée.
  const bl = toPdf(t.page, t.x, t.y + h);
  const br = toPdf(t.page, t.x + w, t.y + h);
  const tl = toPdf(t.page, t.x, t.y);
  const matrix = [(br[0] - bl[0]) / w, (br[1] - bl[1]) / w, (tl[0] - bl[0]) / h, (tl[1] - bl[1]) / h, bl[0], bl[1]];
  const xs = [bl[0], br[0], tl[0], br[0] + tl[0] - bl[0]];
  const ys = [bl[1], br[1], tl[1], br[1] + tl[1] - bl[1]];
  const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const c = rgb(t.color).map((n) => n.toFixed(3)).join(" ");
  // Mêmes marges que la zone de saisie à l'écran : 2 points à gauche, première ligne de base à 0,95 corps.
  const shown = lines.map((l, i) => `1 0 0 1 2 ${(h - 1 - t.size * (0.95 + i * 1.2)).toFixed(2)} Tm ${font.encodeText(l).toString()} Tj`).join("\n");
  const look = doc.context.flateStream(`q ${matrix.map((n) => n.toFixed(4)).join(" ")} cm BT /F ${t.size} Tf ${c} rg\n${shown}\nET Q`, { Type: "XObject", Subtype: "Form", BBox: rect, Resources: { Font: { F: font.ref } } });
  const ref = doc.context.register(doc.context.obj({
    Type: "Annot",
    Subtype: "FreeText",
    Rect: rect,
    F: 4,
    T: PDFHexString.fromText("Open Page"),
    Contents: PDFHexString.fromText(text),
    DA: PDFString.of(`${c} rg /Helv ${t.size} Tf`),
    AP: { N: doc.context.register(look) },
    OPTopLeft: tl,
    OPSize: t.size,
    C: [],
    OPColor: rgb(t.color),
  }));
  page.node.addAnnot(ref);
}

/** Un champ sur plusieurs lignes en taille « automatique » serait écrit en caractères géants : on fixe 11 points. */
function fixFontSize(field: PDFTextField) {
  // Le corps peut être réglé sur le champ ou sur chacune de ses zones ; absent ou 0 veut dire « automatique ».
  const targets = [field.acroField, ...field.acroField.getWidgets()];
  if (targets.some((t) => Number(t.getDefaultAppearance()?.match(/([\d.]+)\s+Tf/)?.[1] ?? 0) > 0)) return;
  for (const t of targets) {
    const look = t.getDefaultAppearance() ?? "0 g";
    t.setDefaultAppearance(/\sTf/.test(look) ? look.replace(/[\d.]+(\s+Tf)/, "11$1") : `${look}\n/Helv 11 Tf`);
  }
}

/** Valeurs saisies dans les champs du formulaire. */
function writeFields(doc: PDFDocument, fields: Map<string, FieldValue>, font: PDFFont) {
  if (!fields.size) return;
  const form = doc.getForm();
  for (const [name, { value }] of fields) {
    const field = form.getFieldMaybe(name);
    if (!field) continue;
    if (field instanceof PDFTextField) {
      checkText(font, String(value));
      if (field.isMultiline()) fixFontSize(field);
      field.setText(String(value) || undefined);
    } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      // Écrit directement l'état : marche aussi quand plusieurs cases d'un même champ ont des valeurs différentes.
      // La valeur lue à l'écran est soit le nom de l'état coché, soit sa valeur d'export (liste /Opt).
      const widgets = field.acroField.getWidgets();
      const states = widgets.map((w) => w.getOnValue());
      const exported = field.acroField.getExportValues()?.map((v) => v.decodeText()) ?? [];
      const off = PDFName.of("Off");
      const on = value === "Off" ? off : states.find((s) => s?.decodeText() === value) ?? states[exported.indexOf(String(value))] ?? off;
      field.acroField.dict.set(PDFName.of("V"), on);
      widgets.forEach((widget, i) => widget.setAppearanceState(states[i] === on ? on : off));
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      const chosen = [value].flat().filter(Boolean);
      chosen.forEach((v) => checkText(font, v));
      if (!chosen.length) field.clear();
      else {
        field.acroField.dict.set(PDFName.of("V"), chosen.length === 1 ? PDFHexString.fromText(chosen[0]) : doc.context.obj(chosen.map((v) => PDFHexString.fromText(v))));
        field.acroField.dict.delete(PDFName.of("I"));
        form.markFieldAsDirty(field.ref);
      }
    }
  }
  form.updateFieldAppearances(font);
}

/** Annotation relue dans un PDF, encore en coordonnées PDF. */
export type Stored =
  | { kind: "highlight"; page: number; quad: number[]; color: string; note: string }
  | { kind: "ink"; page: number; paths: number[][]; color: string; width: number }
  | { kind: "signature"; page: number; corners: number[]; png: string }
  | { kind: "text"; page: number; topLeft: number[]; size: number; color: string; text: string };

/** Supprime les objets d'une annotation retirée : sinon le fichier grossit à chaque enregistrement. */
function discard(doc: PDFDocument, ref: unknown, annot: PDFDict) {
  const drop = (r: unknown) => { if (r instanceof PDFRef) doc.context.delete(r); };
  const ap = annot.lookup(PDFName.of("AP"));
  if (ap instanceof PDFDict) {
    const normal = ap.get(PDFName.of("N"));
    const form = normal instanceof PDFRef ? doc.context.lookup(normal) : undefined;
    const resources = (form as { dict?: PDFDict } | undefined)?.dict?.lookup(PDFName.of("Resources"));
    const xobjects = resources instanceof PDFDict ? resources.lookup(PDFName.of("XObject")) : undefined;
    if (xobjects instanceof PDFDict) {
      for (const [, image] of xobjects.entries()) {
        const stream = image instanceof PDFRef ? (doc.context.lookup(image) as { dict?: PDFDict } | undefined) : undefined;
        drop(stream?.dict?.get(PDFName.of("SMask")));
        drop(image);
      }
    }
    drop(normal);
  }
  drop(ref);
}

/**
 * Retire du PDF les surlignages, dessins, signatures et textes écrits par Open Page et les renvoie à part, pour que l'appli
 * les réaffiche et les laisse modifiables. Ceux des autres logiciels restent dans le PDF, intacts.
 */
export async function extractHighlights(bytes: Uint8Array): Promise<{ bytes: Uint8Array; found: Stored[] }> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const found: Stored[] = [];
  const text = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "");
  const numbers = (a: PDFArray) => Array.from({ length: a.size() }, (_, i) => a.lookup(i, PDFNumber).asNumber());
  doc.getPages().forEach((page, index) => {
    const annots = page.node.Annots();
    if (!annots) return;
    const own: Stored[] = [];
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict) || text(a.lookup(PDFName.of("T"))) !== "Open Page") continue;
      const subtype = a.get(PDFName.of("Subtype"));
      const c = a.lookup(PDFName.of("C"));
      const values = c instanceof PDFArray && c.size() === 3 ? numbers(c) : [1, 0.89, 0.3];
      const color = "#" + values.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("");
      const quad = a.lookup(PDFName.of("QuadPoints"));
      const list = a.lookup(PDFName.of("InkList"));
      if (subtype === PDFName.of("Highlight") && quad instanceof PDFArray) {
        own.unshift({ kind: "highlight", page: index + 1, quad: numbers(quad), color, note: text(a.lookup(PDFName.of("Contents"))) });
      } else if (subtype === PDFName.of("Ink") && list instanceof PDFArray) {
        const border = a.lookup(PDFName.of("BS"));
        const w = border instanceof PDFDict ? border.lookup(PDFName.of("W")) : undefined;
        const paths = Array.from({ length: list.size() }, (_, j) => numbers(list.lookup(j, PDFArray)));
        own.unshift({ kind: "ink", page: index + 1, paths, color, width: w instanceof PDFNumber ? w.asNumber() : 3 });
      } else if (subtype === PDFName.of("Stamp")) {
        const corners = a.lookup(PDFName.of("OPCorners"));
        const png = text(a.lookup(PDFName.of("OPImage")));
        if (!(corners instanceof PDFArray) || !png.startsWith("data:image/png;base64,")) continue;
        own.unshift({ kind: "signature", page: index + 1, corners: numbers(corners), png });
      } else if (subtype === PDFName.of("FreeText")) {
        const topLeft = a.lookup(PDFName.of("OPTopLeft"));
        const size = a.lookup(PDFName.of("OPSize"));
        const tint = a.lookup(PDFName.of("OPColor"));
        if (!(topLeft instanceof PDFArray) || !(size instanceof PDFNumber)) continue;
        const hex = tint instanceof PDFArray ? "#" + numbers(tint).map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("") : "#1c1e22";
        own.unshift({ kind: "text", page: index + 1, topLeft: numbers(topLeft), size: size.asNumber(), color: hex, text: text(a.lookup(PDFName.of("Contents"))) });
      } else continue;
      discard(doc, annots.get(i), a);
      annots.remove(i);
    }
    found.push(...own);
  });
  return { bytes: found.length ? await doc.save() : bytes, found };
}
