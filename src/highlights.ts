import { PDFDocument, PDFHexString } from "pdf-lib";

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
export async function writeHighlights(bytes: Uint8Array, list: Highlight[], toPdf: ToPdf): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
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
  return doc.save();
}
