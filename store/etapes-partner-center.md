# Publier Open Page sur le Microsoft Store

## Reconstruire les paquets

```powershell
.\store\build-packages.ps1
```

Résultat dans `store/packages/` : un `.msixbundle` (ARM64 + x64), non signé (le Store le signe). La version Store n'a pas la mise à jour intégrée : le Store s'en charge.

## Dans le Partner Center (https://partner.microsoft.com/dashboard)

1. **Nouveau produit → Application MSIX ou PWA**, réserver le nom « Open Page ».
2. **Gestion des produits → Identité du produit** : comparer avec `store/msix/AppxManifest.xml`. Les trois valeurs doivent être identiques, sinon corriger le manifeste et reconstruire.

   | Manifeste | Champ du Partner Center |
   |---|---|
   | `Identity Name` = `PanameDev.OpenPage` (**supposé**) | Package/Identity/Name |
   | `Identity Publisher` = `CN=7F1E09F2-DEDF-4730-B10D-33524DDCE3C7` (repris de Desk Mail) | Package/Identity/Publisher |
   | `PublisherDisplayName` = `Paname Dev` | Package/Properties/PublisherDisplayName |

   Si le nom réservé n'est pas « Open Page », changer aussi les deux `DisplayName`.
3. **Nouvelle soumission** : tarifs (gratuit), propriétés (catégorie, URL de confidentialité), classification d'âge.
4. **Packages** : déposer le `.msixbundle`, puis justifier `runFullTrust` (texte dans la fiche).
5. **Fiche Store (fr-FR)** : textes, captures et logo de `fiche-microsoft-store.md`.
6. **Notes de certification** (texte dans la fiche), puis envoyer. Délai habituel : de quelques heures à 3 jours ouvrés.

## Avant d'envoyer

- La page https://panamedev.fr/legal/open-page.html doit être à jour (copie de `public/confidentialite.html`, faite depuis le dépôt du showroom).
- Essai du paquet installé (mode développeur de Windows activé) :
  ```powershell
  Add-AppxPackage -Register .\store\build\arm64\AppxManifest.xml
  ```
  Vérifier : ouverture par double-clic sur un PDF, enregistrement, signature. Désinstaller ensuite :
  ```powershell
  Get-AppxPackage PanameDev.OpenPage | Remove-AppxPackage
  ```
- Si possible, passer le Windows App Certification Kit sur le paquet.

## Versions suivantes

Changer le numéro dans `package.json`, `tauri.conf.json` et `Cargo.toml`, relancer le script, déposer le nouveau `.msixbundle`. La version du paquet est calculée : `0.3.0` devient `1.3.0.0`.
