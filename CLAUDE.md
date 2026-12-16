# Open Page

Appli de bureau (Tauri 2 + TypeScript/Vite) pour lire et annoter des PDF (pdf.js) et lire des fichiers HTML locaux. Fonctionne sans connexion. Cible principale : Windows ARM64.

## Commandes
- `npm install` puis `npm run tauri dev` : lancer l'appli (Rust + prérequis Tauri de l'OS requis).
- `npm run build` : vérifie les types (`tsc`) et construit le front. `cargo check` dans `src-tauri/` pour le Rust.
- Build Windows ARM64 / x64 : workflow GitHub Actions `Build Windows` (installeur NSIS dans les artefacts).

## Repères
- Front : `src/main.ts` (lecteur, zoom, recherche, thème, à propos), `src/annotate.ts` (surlignage, notes, enregistrement), `src/draw.ts` (dessin à main levée), `src/sign.ts` (signature), `src/textbox.ts` (texte libre), `src/forms.ts` (champs de formulaire), `src/organize.ts` + `src/pages.ts` (écran Pages : ordre, rotation, fusion, extraction) et `src/highlights.ts` (écriture des annotations /Highlight dans le PDF avec pdf-lib), `src/update.ts` (mises à jour intégrées, plugin updater de Tauri), `src/styles.css`, `index.html`. `public/` : cmaps et polices pdf.js (hors ligne), `confidentialite.html`.
- Rust : `src-tauri/src/lib.rs` (commandes `read_file`, `write_file`, `initial_file`, `allow_dir` pour le lecteur HTML via le protocole `asset:`).
- Microsoft Store : `store/` (manifeste MSIX, `build-packages.ps1`, fiche, étapes). La version Store (`VITE_STORE=1`) n'a pas la mise à jour intégrée.
- Le suivi des tâches est dans Tool Proj, projet « Liseuse PDF HTML » (nom de travail).
- Tableau d'avancement : `AVANCEMENT.md` ; le mettre à jour quand une fonction est finie ou publiée.
- Icône : `branding/` (brouillons et PNG source) ; icônes générées avec `npx tauri icon`.

## Charte Paname Dev
- La charte commune est dans `MaxPyroli/showroom`, fichier `CHARTE.md` (lien brut, branche de travail actuelle : https://raw.githubusercontent.com/MaxPyroli/showroom/claude/modest-babbage-vp5jts/CHARTE.md ; remplacer par `main` quand la branche sera fusionnée). La lire au début d'une tâche qui touche à l'interface, aux textes, aux pages légales, au README ou au store.
- Identité à utiliser telle quelle : éditeur « Paname Dev », contact `contact@panamedev.fr`, copyright `© 2026 Paname Dev`, mention « Codé par Claude, pensé par Paname Dev » (formule unique, à quelques endroits « signature » seulement : à propos, pied de page, README, description du store). **Pas de slogan « sans pub, sans pistage »** dans l'interface, les pieds de page, les fiches, les badges ni les README : l'absence de pub et de pistage se dit **seulement dans la page de confidentialité** (et la déclaration « Sécurité des données » du store). Ne pas écrire « données chez toi » ni « hors-ligne » sauf si c'est exact pour l'app. Aucune requête vers un tiers pour afficher l'app : polices, bibliothèques et scripts hébergés avec l'app ; les services nécessaires (cartes, API, base de données) sont nommés dans la page de confidentialité. Toute app a une page de confidentialité, un seul nom partout et une mention de conception exacte.
- Si l'app s'écarte de la charte, le signaler à l'utilisateur au lieu de corriger en silence ; si une décision de design est prise dans l'app, la rappeler à l'utilisateur à la fin pour qu'il la fasse noter dans la charte (section 8) depuis la conversation du showroom : une conversation d'app ne modifie pas ce dépôt.
- Vitrine : le dossier `showroom/` règle ma page sur panamedev.fr (charte, sections 14 et 15) ; le tenir à jour quand le nom, le type, la couleur, les fonctionnalités, les liens, l'icône, les captures ou la confidentialité changent. Fiche invalide = le site garde l'ancienne version.

## Spécifique à Open Page
- Nom : « Open Page » (identifiant `fr.panamedev.openpage`). Accent : cyan de la réserve de la charte (`#0a8ca9`, encre `#046378`, sombre `#3dbfdc`) ; icône : deux feuilles (PDF + HTML) et un surligneur.
- Ne plus écrire « hors ligne » : l'appli contacte GitHub pour les mises à jour (au lancement, désactivable, et à la demande). Écrire « fonctionne sans connexion ». Mises à jour : clé publique dans `tauri.conf.json`, clé privée hors dépôt, workflow `Release` sur tag `v*`. Réserve : une page HTML ouverte peut demander des ressources en ligne ; voir `public/confidentialite.html` (à mettre à jour avec la date si on change quoi que ce soit).
