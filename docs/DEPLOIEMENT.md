# Déploiement — Exécutable Windows autonome

Ce guide explique comment **packager** l'application en un exécutable Windows unique
(`.exe`), le **distribuer**, et comment les utilisateurs s'en servent — sans installer
Node.js ni aucune dépendance.

L'exécutable embarque le runtime Node, le serveur compilé, l'interface web (`public/`) et
la bibliothèque de specs (`spec-library/`). Au lancement, il démarre le serveur local et
ouvre automatiquement le navigateur par défaut sur l'application.

---

## 1. Générer l'exécutable (poste de build)

Prérequis sur le poste qui fabrique l'exe :
- **Node.js ≥ 18** et **npm**
- les dépendances installées : `npm install`

Commande de packaging (cible Windows 64 bits) :

```bash
npm run package
```

Cela effectue deux étapes :
1. `npm run build` — compile le TypeScript (`src/` → `dist/`).
2. `pkg` — produit l'exécutable dans **`release/VivAPI-Validator.exe`**.

> Pour générer en plus les binaires macOS et Linux : `npm run package:all`
> (les exécutables sont déposés dans `release/`).

La première exécution de `pkg` télécharge les bases Node correspondant aux cibles ; les
suivantes sont plus rapides (cache local).

---

## 2. Distribuer

L'exécutable est **autonome** : il suffit de partager le fichier
`release/VivAPI-Validator.exe` (copie réseau, clé USB, etc.).

Fichiers créés **à côté de l'exe** au premier lancement (ne pas les embarquer dans l'exe) :

| Élément            | Rôle                                                              |
|--------------------|-------------------------------------------------------------------|
| `logs/`            | journaux des appels API (un fichier par jour)                     |
| `uploads/`         | fichiers temporaires d'analyse de spec                            |
| `api-targets.json` | cibles de la page « Statut des APIs » (aucun secret ; optionnel)  |

> Il est donc recommandé de placer l'exe dans **son propre dossier** (ex:
> `VivAPI-Validator/VivAPI-Validator.exe`), afin que ces éléments restent rangés.

Ce qui est **embarqué dans l'exe** (lecture seule, rien à copier) : l'interface web et la
bibliothèque de specs `spec-library/`.

---

## 3. Utiliser (poste utilisateur)

1. Double-cliquer sur `VivAPI-Validator.exe`.
2. Une fenêtre console s'ouvre (le serveur) et le **navigateur par défaut** s'ouvre sur
   `http://localhost:3001`.
3. Pour quitter : fermer la fenêtre console.

Aucune installation n'est requise. Si le port 3001 est déjà pris, voir la variable
`PORT` ci-dessous.

### Variables d'environnement (optionnelles)

On peut lancer l'exe depuis un terminal en définissant des variables :

| Variable        | Effet                                                                  |
|-----------------|------------------------------------------------------------------------|
| `PORT`          | port d'écoute (défaut : `3001`)                                        |
| `NODE_ENV`      | `production` (vérifie les certificats SSL) ou `development` (les ignore)|
| `OPEN_BROWSER`  | `0` pour **ne pas** ouvrir le navigateur au lancement                   |

Exemple (PowerShell) :

```powershell
$env:PORT=4000; .\VivAPI-Validator.exe
```

---

## 4. Sécurité — stockage du Client Secret

Le Client Secret d'une cible se définit dans l'onglet **Environnements** (affichage / modification
derrière le mot de passe du profil, valable 8 h, avec historique des modifications, jamais les
valeurs). L'en-tête n'affiche qu'un voyant « Secret enregistré / manquant ».

Selon le mode d'exécution :

- **Application de bureau (installeur Electron)** : le secret est chiffré par **Windows** via
  `safeStorage` (clé liée au compte utilisateur, aucune clé dans le code) et stocké dans
  `%APPDATA%\VivAPI Validator\secrets.json`. Un fichier copié sur un autre poste ou lu par un
  autre utilisateur Windows reste illisible. Production comprise.
- **Exe `pkg` / navigateur** : repli sur une **obfuscation locale** (clé fixe embarquée dans
  l'application). Le secret n'apparaît pas en clair dans le stockage, mais ce n'est **pas** un
  coffre-fort.

> ⚠️ **Portée de la protection.** Le mot de passe du profil protège l'interface ; la protection
> réelle est celle de Windows. Un logiciel qui s'exécute sous votre session peut demander lui-même
> le déchiffrement. Les secrets ne figurent jamais en clair dans « Sauvegarder mes données » ;
> ils n'y entrent que chiffrés par un mot de passe de sauvegarde.
>
> Les routes serveur Bitwarden (`/api/status/*`) sont **désactivées par défaut**
> (`VIVAPI_ENABLE_STATUS=1` pour les réactiver : voir l'analyse de sécurité avant de le faire).

Par ailleurs, les journaux (`logs/`) **masquent automatiquement** les valeurs sensibles
(`client_secret`, `password`, `token`, `access_token`, `authorization`).

---

## 5. Dépannage

- **Le navigateur ne s'ouvre pas** : ouvrir manuellement `http://localhost:3001`.
- **Port déjà utilisé** : relancer avec `PORT` différent (voir ci-dessus).
- **Antivirus / SmartScreen** bloque l'exe : les binaires `pkg` non signés peuvent déclencher
  un avertissement Windows. Autoriser l'exécution, ou signer l'exe avec un certificat interne.
- **Les specs n'apparaissent pas** : la bibliothèque est embarquée dans l'exe ; régénérer
  l'exe après avoir ajouté des fichiers dans `spec-library/`.
