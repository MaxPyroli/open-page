# Fiche Microsoft Store — Open Page

Textes à copier dans le Partner Center (Soumission → Fiche Store → fr-FR). Rien n'annonce une fonction absente de l'appli.

## Informations de base

| Champ | Valeur |
|---|---|
| Nom du produit | **Open Page** (à réserver ; s'il est pris, voir `etapes-partner-center.md`) |
| Catégorie | Productivité |
| Prix | Gratuit |
| Copyright | © 2026 Paname Dev |
| Site web | https://panamedev.fr |
| Contact support | contact@panamedev.fr |
| Politique de confidentialité | https://panamedev.fr/legal/open-page.html |

## Description courte

Lis, annote et signe tes PDF, réorganise leurs pages, ouvre tes fichiers HTML. Rapide, en français, sur PC ARM comme x64.

## Description

Open Page est une application de bureau simple pour tes PDF et tes pages HTML.

Ouvre un PDF, surligne, note, dessine, remplis un formulaire, pose ta signature, puis enregistre : tes ajouts sont écrits dans le fichier. Tu peux aussi réorganiser les pages, fusionner plusieurs PDF ou en extraire une partie.

LIRE
• Affichage continu, zoom au trackpad, recherche dans le texte.
• Thème clair, sombre ou automatique ; les images gardent leurs couleurs.
• Documents récents sur l'écran d'accueil.
• Fichiers HTML de ton ordinateur, scripts bloqués tant que tu ne les autorises pas.

ANNOTER ET REMPLIR
• Surlignage avec notes, dessin à main levée, texte libre.
• Formulaires PDF à remplir.
• Signature dessinée ou importée depuis une image (signature visuelle, pas une signature électronique certifiée).

ORGANISER LES PAGES
• Changer l'ordre, pivoter, supprimer.
• Fusionner des PDF, extraire des pages dans un nouveau fichier.

Open Page fonctionne sans connexion et ne demande aucun compte. La modification du texte déjà présent dans un PDF n'est pas proposée.

Codé par Claude, pensé par Paname Dev.

## Fonctionnalités (une ligne chacune)

1. Lecture de PDF avec zoom et recherche
2. Surlignage, notes et dessin à main levée
3. Formulaires PDF à remplir et texte libre
4. Signature dessinée ou importée
5. Réorganiser, pivoter et supprimer des pages
6. Fusionner des PDF et extraire des pages
7. Lecture de fichiers HTML locaux, scripts au choix
8. Natif ARM64 et x64, thème clair ou sombre

## Mots-clés (7 maximum)

`PDF` · `lecteur PDF` · `annoter` · `signer un PDF` · `fusionner PDF` · `formulaire` · `HTML`

## Nouveautés de cette version

Première version d'Open Page sur le Microsoft Store.

## Images

| Quoi | Fichier |
|---|---|
| Captures d'écran (documents inventés) | `store/screenshots/` (1920×1080) |
| Logo « boîte » 1:1 | `store/logos/store-1080x1080.png` |
| Logo 300×300 | `store/logos/store-300x300.png` |

## Classification d'âge (questionnaire IARC)

Outil sans contenu propre : violence, sexe, langage, drogues, jeux d'argent, achats intégrés, communication entre utilisateurs, partage de position = **non**. Résultat attendu : tout public.

## Justification de `runFullTrust`

> Open Page is a desktop PDF reader and editor written in Rust (Tauri) and packaged as a full-trust Win32 app. It needs full trust to open the files the user picks, drags onto the window or double-clicks, to save annotated PDFs back to the same location, and to load the images and style sheets next to a local HTML file.

## Notes pour les testeurs de certification

> No account or network connection is needed. The UI is in French. Launch the app, click "Ouvrir un fichier" and pick any PDF. Toolbar: "Pages" (reorder, rotate, merge, extract), "Dessin" (freehand), "Texte" (add text), "Signer" (signature), "Enregistrer" (save). Select text to highlight it and add a note. The "⋯" menu holds Save a copy, theme and About (privacy page and licences). HTML files open read-only; scripts are blocked unless the user enables them.
