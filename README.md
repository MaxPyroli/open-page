# Open Page

Lis et annote des **PDF**, lis des fichiers **HTML** locaux.
Application de bureau native (Tauri), légère, qui fonctionne sans connexion : aucun fichier ne quitte ton ordinateur. Elle contacte seulement GitHub pour chercher les mises à jour.

Cible principale : **Windows ARM64** (aussi Windows x64, macOS et Linux).

## Télécharger

- [Microsoft Store](https://apps.microsoft.com/detail/9pk0gzg5tm8t) : installation et mises à jour par le Store.
- [Installeurs GitHub](https://github.com/MaxPyroli/open-page/releases/latest) (x64 et ARM64) : mises à jour intégrées.

## État (V1 en cours)

- [x] Ouvrir un PDF (bouton, glisser-déposer, double-clic), affichage continu
- [x] Zoom (dont trackpad et tactile), navigation par page, recherche de texte, thème auto / clair / sombre
- [x] Écran « À propos » et page de confidentialité
- [x] Ouvrir un fichier `.html` local (iframe isolée, ressources relatives du dossier)
- [x] Annotations : surlignage, notes, dessin, signature
- [x] Pages : réorganiser, pivoter, supprimer, fusionner, extraire
- [x] Formulaires PDF et texte libre sur la page
- Plus tard : modification du texte existant (piste : MuPDF WASM)

Le tableau complet est dans [AVANCEMENT.md](AVANCEMENT.md). Le suivi détaillé est dans le projet « Liseuse PDF HTML » de Tool Proj (nom de travail du projet, avant le choix d'Open Page).

## Développement

Prérequis : [Node 22+](https://nodejs.org), [Rust](https://rustup.rs) et les
[prérequis Tauri](https://tauri.app/start/prerequisites/) de ton OS
(Windows : Visual Studio Build Tools avec « Desktop development with C++ »
+ le composant **ARM64 build tools** si tu es sur ARM).

```bash
npm install
npm run tauri dev      # lance l'app en développement
npm run tauri build    # produit l'installeur
```

Le workflow GitHub Actions `Build Windows` produit l'installeur NSIS pour
Windows ARM64 et x64 (artefacts téléchargeables depuis l'onglet Actions).

## Mises à jour intégrées

L'appli cherche une nouvelle version sur GitHub (au lancement, désactivable, ou via le menu « ⋯ ») et s'installe par-dessus l'ancienne. Les mises à jour sont signées : la clé publique est dans `src-tauri/tauri.conf.json`, la clé privée n'est **jamais** dans le dépôt (copie locale : `~/.tauri/openpage-updater.key`).

Publier une version : mettre le même numéro dans `package.json`, `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`, commiter, puis `git tag vX.Y.Z && git push origin vX.Y.Z`. Le workflow `Release` construit les deux installeurs signés, crée la release et son `latest.json`. Prérequis : le secret GitHub `TAURI_SIGNING_PRIVATE_KEY` (contenu du fichier de clé privée).

## Stack

Tauri 2 (Rust + WebView du système) · TypeScript + Vite · pdf.js (affichage) ·
pdf-lib (écriture des PDF).

---

© 2026 · Codé par Claude, pensé par Paname Dev · contact@panamedev.fr
