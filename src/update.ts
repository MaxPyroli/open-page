// Mises à jour intégrées : l'appli demande à GitHub (releases du dépôt) s'il existe une version plus récente,
// puis télécharge l'installeur signé et le lance. Rien n'est envoyé à part la requête HTTPS elle-même.
import { check } from "@tauri-apps/plugin-updater";
import { ask } from "@tauri-apps/plugin-dialog";
import { dirty } from "./annotate";

const note = document.getElementById("note") as HTMLElement;
const AUTO_KEY = "autoUpdate";
let busy = false;
let noteTimer = 0;

function say(text: string, sticky = false) {
  window.clearTimeout(noteTimer);
  note.textContent = text;
  note.hidden = false;
  if (!sticky) noteTimer = window.setTimeout(() => (note.hidden = true), 5000);
}

export const autoCheckEnabled = () => localStorage.getItem(AUTO_KEY) !== "0";
export function setAutoCheck(on: boolean) { localStorage.setItem(AUTO_KEY, on ? "1" : "0"); }

/** `manual` : l'utilisateur a cliqué, on lui répond dans tous les cas ; sinon on ne dit rien tant qu'il n'y a rien de neuf. */
export async function checkForUpdate(manual: boolean) {
  if (busy) return;
  busy = true;
  try {
    if (manual) say("Recherche d'une mise à jour…", true);
    const update = await check();
    if (!update) { if (manual) say("Open Page est à jour."); else note.hidden = true; return; }
    note.hidden = true;
    if (dirty) {
      say(`La version ${update.version} est disponible. Enregistre tes annotations, puis relance la recherche (menu ⋯).`);
      return;
    }
    const yes = await ask(`Open Page ${update.version} est disponible. Mettre à jour maintenant ? L'appli se fermera puis se rouvrira.`, {
      title: "Open Page", kind: "info", okLabel: "Mettre à jour", cancelLabel: "Plus tard",
    });
    if (!yes) return;
    let total = 0, done = 0;
    say("Téléchargement de la mise à jour…", true);
    await update.downloadAndInstall((e) => {
      if (e.event === "Started") total = e.data.contentLength ?? 0;
      else if (e.event === "Progress") {
        done += e.data.chunkLength;
        if (total) say(`Téléchargement : ${Math.round((done / total) * 100)} %`, true);
      } else if (e.event === "Finished") say("Installation…", true);
    });
  } catch (err) {
    console.error("mise à jour", err);
    if (manual) say("Impossible de vérifier les mises à jour. Es-tu connecté à Internet ?");
    else note.hidden = true;
  } finally {
    busy = false;
  }
}
