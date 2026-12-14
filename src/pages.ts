// Assemblage de pages : réorganiser, supprimer, pivoter, fusionner et extraire. Sans interface (voir organize.ts).
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, degrees, type PDFPage } from "pdf-lib";

export interface PageItem {
  source: number; // index dans la liste des PDF ; 0 est le document ouvert
  page: number; // 0-based, dans son PDF d'origine
  rotate: number; // quarts de tour ajoutés, en degrés (0, 90, 180, 270)
}

const name = (s: string) => PDFName.of(s);
const text = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "");

/**
 * Construit le PDF demandé à partir du document ouvert (sources[0]) et des PDF ajoutés.
 * Le document ouvert est réarrangé sur place : ses formulaires, signets et liens restent.
 * Les pages écartées sont réellement retirées du fichier, pas seulement masquées.
 */
export async function assemble(sources: Uint8Array[], items: PageItem[]): Promise<Uint8Array> {
  if (!items.length) throw new Error("il faut garder au moins une page.");
  const doc = await PDFDocument.load(sources[0], { updateMetadata: false });
  const context = doc.context;
  const original = doc.getPages();
  const chosen = new Map<PageItem, PDFPage>();
  for (const item of items) if (item.source === 0) chosen.set(item, original[item.page]);

  for (let s = 1; s < sources.length; s++) {
    const wanted = items.filter((i) => i.source === s);
    if (!wanted.length) continue;
    const donor = await PDFDocument.load(sources[s], { updateMetadata: false });
    const copies = await doc.copyPages(donor, wanted.map((i) => i.page));
    wanted.forEach((item, i) => chosen.set(item, copies[i]));
    adoptFields(doc, copies);
  }

  const pages = items.map((item) => ({ item, page: chosen.get(item)! }));
  for (const { item, page } of pages) {
    // Certains attributs sont hérités de l'arbre des pages : on les pose sur la page avant de la déplacer.
    for (const key of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
      const value = page.node.getInheritableAttribute(name(key));
      if (value) page.node.set(name(key), value);
    }
    if (item.rotate) {
      page.setRotation(degrees((page.getRotation().angle + item.rotate) % 360));
      freeze(page);
    }
  }

  const rootRef = doc.catalog.get(name("Pages")) as PDFRef;
  const root = context.lookup(rootRef, PDFDict);
  for (const { page } of pages) page.node.set(name("Parent"), rootRef);
  root.set(name("Kids"), context.obj(pages.map((p) => p.page.ref)));
  root.set(name("Count"), context.obj(pages.length));

  const kept = new Set(pages.map((p) => p.page.ref));
  pruneFields(doc, pages.map((p) => p.page));
  for (const page of original) if (!kept.has(page.ref)) context.delete(page.ref);
  collectGarbage(doc);
  return doc.save({ updateFieldAppearances: false });
}

/** Une signature ou un texte posé sur une page qu'on pivote tourne avec elle : il n'est plus modifiable. */
function freeze(page: PDFPage) {
  const annots = page.node.Annots();
  if (!annots) return;
  for (let i = 0; i < annots.size(); i++) {
    const a = annots.lookup(i);
    if (!(a instanceof PDFDict) || text(a.lookup(name("T"))) !== "Open Page") continue;
    const subtype = a.get(name("Subtype"));
    if (subtype === name("Stamp") || subtype === name("FreeText")) a.set(name("T"), PDFHexString.fromText("Open Page (fixe)"));
  }
}

/** Les champs de formulaire des pages ajoutées doivent être déclarés dans le document d'arrivée. */
function adoptFields(doc: PDFDocument, pages: PDFPage[]) {
  const roots = new Set<PDFRef>();
  for (const page of pages) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      let ref = annots.get(i);
      let dict = annots.lookup(i);
      if (!(ref instanceof PDFRef) || !(dict instanceof PDFDict) || dict.get(name("Subtype")) !== name("Widget")) continue;
      for (let parent = dict.get(name("Parent")); parent instanceof PDFRef; parent = (dict as PDFDict).get(name("Parent"))) {
        ref = parent;
        dict = doc.context.lookup(parent, PDFDict);
      }
      roots.add(ref as PDFRef);
    }
  }
  if (!roots.size) return;
  const form = doc.catalog.getOrCreateAcroForm();
  const taken = new Set(form.getFields().map(([field]) => field.getPartialName()));
  for (const ref of roots) {
    const dict = doc.context.lookup(ref, PDFDict);
    const base = text(dict.lookup(name("T")));
    // Deux champs de même nom partageraient leur valeur : on renomme le nouveau venu.
    let label = base;
    for (let n = 2; taken.has(label); n++) label = `${base} (${n})`;
    if (label !== base) dict.set(name("T"), PDFHexString.fromText(label));
    taken.add(label);
    form.addField(ref);
  }
}

/** Retire du formulaire les champs dont toutes les cases étaient sur des pages écartées. */
function pruneFields(doc: PDFDocument, pages: PDFPage[]) {
  const form = doc.catalog.lookup(name("AcroForm"));
  if (!(form instanceof PDFDict)) return;
  const shown = new Set<unknown>();
  for (const page of pages) page.node.Annots()?.asArray().forEach((ref) => shown.add(ref));
  const prune = (list: PDFArray) => {
    for (let i = list.size() - 1; i >= 0; i--) {
      const field = list.lookup(i);
      if (!(field instanceof PDFDict)) continue;
      const kids = field.lookup(name("Kids"));
      let keep = true;
      if (kids instanceof PDFArray) {
        prune(kids);
        keep = kids.size() > 0;
      } else if (field.get(name("Subtype")) === name("Widget")) keep = shown.has(list.get(i));
      if (!keep) list.remove(i);
    }
  };
  const fields = form.lookup(name("Fields"));
  if (fields instanceof PDFArray) prune(fields);
}

/** Supprime les objets que plus rien ne référence (contenu des pages retirées, images, polices). */
function collectGarbage(doc: PDFDocument) {
  const context = doc.context;
  const seen = new Set<PDFRef>();
  const todo: unknown[] = [context.trailerInfo.Root, context.trailerInfo.Info, context.trailerInfo.Encrypt];
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      todo.push(context.lookup(o));
    } else if (o instanceof PDFDict) todo.push(...o.values());
    else if (o instanceof PDFArray) todo.push(...o.asArray());
    else if (o instanceof PDFStream) todo.push(...o.dict.values());
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
}
