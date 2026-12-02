# Changelog

Toutes les modifications notables de ce projet sont documentées dans ce fichier.

Le format s'inspire de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/)
et le projet suit le [versionnage sémantique](https://semver.org/lang/fr/) (SemVer).

## [1.8.0] - 2026-12-02

### Ajouté
- **Vue Manuel : onglet « Réponse corrigée »** : le schéma attendu rempli de valeurs réelles. Les valeurs de la
  réponse reçue qui respectent le schéma sont reprises, les valeurs absentes ou non conformes sont remplacées
  (example, default, enum, format, borne minimale, sinon valeur type). Le bouton Copier suit l'onglet affiché.

## [1.7.0] - 2026-12-02

### Ajouté
- **Test complet : typologie de produit** : sélecteur (onglet « Données initiales » et étape Découverte) pour
  choisir l'offre utilisée par les routes de calendrier : Auto (séance horaire, sinon séance journée),
  Open, Daté avec séance (`isFullDay` vrai), Séance (créneau horaire). « Daté » (date sans séance) est
  préparé mais désactivé. Choix mémorisé par cible. Aucune offre de la typologie : échec explicite.
- `findProductCodes` est testée avec chaque typologie trouvée en amont (open, daté avec séance, séance) ;
  le détail s'affiche dans « Typologies testées » et le pire résultat donne le statut de la route.
## [1.6.0] - 2026-12-02

### Modifié
- **Champ « Client Secret » retiré de l'en-tête** (et la case « Mémoriser le secret ») : le secret se
  définit uniquement dans l'onglet Environnements. L'en-tête affiche un voyant « Secret enregistré »
  (vert) ou « Secret manquant » (ambre, lien vers l'onglet), aussi pour la cible B du comparatif.
  Le secret est relu automatiquement du stockage sécurisé à la sélection de la cible ; un appel sans
  secret affiche un message explicite au lieu d'échouer en authentification.

## [1.5.1] - 2026-12-02
### Corrigé
- **Largeur des pages** : le cadre principal des pages Validateur, Environnements, Administration,
  Documentation et Statut était plafonné (1400 à 1800 px) puis centré, ce qui laissait des marges
  vides sur une grande fenêtre. Les blocs occupent maintenant toute la largeur de la fenêtre
  (marge de 16 à 32 px de chaque côté).
### Interne
- Mode de test automatisé de l'application de bureau : taille de fenêtre imposable
  (`VIVAPI_SMOKE_SIZE`).

## [1.5.0] - 2026-12-02
### Ajouté
- **Onglet « Environnements »** : tableau de toutes les cibles (environnement, libellé, URL, Client
  ID, scope, secret, date et auteur de dernière modification). Les secrets sont masqués ; les
  afficher (remasquage automatique après 30 s), les copier, les définir ou les supprimer exige
  d'avoir déverrouillé l'accès avec le **mot de passe de son profil** (valable 8 h ; une connexion
  par mot de passe déverrouille d'emblée ; 5 essais puis 30 s d'attente). Chaque profil ne voit que
  les environnements qui lui sont autorisés ; un profil sans mot de passe ne peut pas déverrouiller.
- **Historique des modifications** des environnements : qui, quand, quoi (ancienne → nouvelle valeur
  des champs) ; pour les secrets, uniquement « défini / modifié / supprimé / affiché », jamais la
  valeur. Local au poste, inclus dans « Sauvegarder mes données » (1000 dernières entrées).
- **Secrets protégés** : dans l'application de bureau, le Client Secret et les mots de passe de
  compte des scénarios sont chiffrés par Windows (Electron `safeStorage`, clé liée au compte
  utilisateur) dans `secrets.json`, et plus dans le `localStorage`. Migration automatique des
  anciens secrets au premier lancement. Les secrets de **production** peuvent désormais être
  enregistrés (les mots de passe de compte des scénarios restent non mémorisés en production).
  Clé de stockage d'un secret de cible : URL + Client ID (deux cibles à la même URL ont chacune
  leur secret).
- **Sauvegarde / restauration** : « Sauvegarder mes données » n'inclut plus jamais de secret en
  clair ; option d'inclure les secrets chiffrés par un mot de passe de sauvegarde (PBKDF2-SHA256
  600 000 itérations + AES-256-GCM), restaurables sur un autre poste, y compris depuis l'écran de
  première configuration.
- **Partage d'une cible** (URL, Client ID, scope, environnement, secret) : bloc
  `VIVAPI-SHARE:1:…` chiffré par un mot de passe de partage généré (≈116 bits), avec validité
  (1 h / 24 h / 7 j / sans limite) contrôlée par l'application du destinataire, et import d'un bloc
  reçu (création ou mise à jour de la cible).
- Date et auteur de modification (`updatedAt`, `updatedBy`) sur les cibles de la configuration.
### Modifié
- La gestion des **cibles** (ajout, modification, suppression) quitte la page Administration pour
  l'onglet Environnements (règles inchangées : administrateurs ; production réservée au super admin).
- La case « Mémoriser le secret » de l'en-tête est disponible dans tous les environnements et ne
  supprime plus jamais un secret (l'oubli se fait dans l'onglet Environnements).
### Sécurité
- Les routes serveur `/api/status/*` (Bitwarden, sans authentification et avec CORS ouvert) ne sont
  plus montées par défaut : `VIVAPI_ENABLE_STATUS=1` pour les réactiver.
- En mode test automatisé, l'application de bureau utilise un profil et un port (3499) dédiés et ne
  touche plus au profil de l'application installée.

## [1.4.0] - 2026-12-01
### Ajouté
- **Application de bureau (Electron) + installeur Windows** : l'outil s'ouvre dans sa propre
  fenêtre, sans navigateur. Installeur versionné `VivAPI-Validator-Setup-<version>.exe`
  (`npm run dist`), installation par utilisateur sans droits administrateur, mise à jour sur
  place par-dessus une version plus ancienne, données conservées à la désinstallation.
  Serveur en écoute locale uniquement (127.0.0.1) sur le port fixe 3417 ; données dans
  `%APPDATA%\VivAPI Validator`. Lancement depuis les sources : `npm run app`.
- **Sauvegarde / restauration des données locales** (boutons du header) : fichier JSON contenant
  paramètres, corps, cartes, valeurs initiales, historique des cibles ; la configuration
  (profils, droits, cibles) est incluse pour les administrateurs. Le fichier est aussi accepté
  par l'écran de première configuration (migration depuis le navigateur ou un autre poste).
- **Mode Manuel refondu façon Postman** : routes groupées par tag avec recherche, barre d'URL
  éditable (indicateur « URL modifiée » + retour à l'URL générée), tableau de paramètres avec
  indicateur de sauvegarde par paramètre (valeur mémorisée par cible, partagée par nom entre
  routes), éditeur de corps JSON, réponse sous les paramètres (corps, écarts de schéma, schéma
  attendu) conservée par route, bouton Envoyer dans le header (Ctrl+Entrée).
- **Mode comparatif** : même route envoyée à deux cibles A / B (ligne cible + secret B sous le
  header), onglets de paramètres, les deux URL visibles, deux réponses côte à côte et diff JSON
  (option « structure seule »).
- **Mode « Test complet »** : carte interactive des routes (simulation de forces, glisser,
  zoom, création de liens à la souris). Les liens « champ de réponse de A → paramètre de B » sont
  pré-remplis (rapprochement des noms) puis modifiables ; les données introuvables via un appel
  sont listées (filtrables) et à saisir par cible ; exécution dans l'ordre des dépendances,
  routes en écriture ignorées hors développement. Un nœud « Offre horodatée » retrouve, comme les
  scénarios, une offre à séance via les familles pour alimenter les routes de calendrier. La carte
  est propre à une version de spec, exportable / importable en JSON, reprenable d'une autre version.
  Nouvel id de droit `full-api-test`.
- **Scénarios — quotas** : `findQuotaByPerformance` est appelé quand la séance porte des quotas
  (`isQuota`), dans les trois modes ; le `quotaCode` est informatif (l'API répartit à l'achat).
- **Bibliothèque de specs** : versions 1.11.19 et 1.11.22 (nouvelle route `findLastOrder`).
- Serveur : `POST /api/spec-io` (champs de réponse par route), `urlOverrides` sur
  `/api/validate-batch` (URL modifiée, refusée si elle sort de la cible choisie), variables
  `VIVAPI_DATA_DIR` et `HOST`.
### Documentation
- Schémas de flux au format draw.io, liste des routes de la 1.11.17 en CSV.

## [1.3.1] - 2026-10-19

### Corrigé
- **Scénarios (semi-auto / manuel)** : les étapes catalogue `findParentFamilies` et
  `readParentFamily` garantissent désormais leurs paramètres requis (`code`, `locale`,
  `parentFamilyCode`) — corrige l'appel `readParentFamily` parti sans code famille sur
  « Panier seul ».
- **Scénarios (semi-auto)** : correction d'un plantage « collected is undefined » lors de la
  préparation d'une étape (le contexte n'était pas transmis à `defaultParams`).
- **Scénarios (auto)** : `findParentFamilies` reçoit explicitement `code` et `locale` lors de
  l'énumération des familles (robustesse).

## [1.3.0] - 2026-10-19

### Ajouté
- **Header réorganisé** : nouvelle barre « contexte de test » (2ᵉ ligne) regroupant le switch
  Manuel/Scénario, le sélecteur de version YAML, le **sélecteur de cible**, le **Client Secret**
  (+ case mémoriser) et l'import/export. La section « Authentification » est masquée (URL et
  Client ID proviennent de la cible).
- **Couleur de la cible selon l'environnement** : bordure et icône vertes (dev), ambre (préprod),
  rouges (prod).
- **Mémorisation de la dernière cible** sélectionnée (re-sélectionnée au chargement).
- **Scénarios — identifiants de compte mémorisés par cible** (autocomplétion applicative) :
  identifiant et mot de passe (chiffré hors prod) re-proposés, sans injection parasite du navigateur.
- **Console API — bouton « Corps »** sur chaque entrée pour afficher le corps de la requête
  envoyée (modale dédiée) ; corps désormais disponible aussi pour les appels manuels.
- **Documentation — vue « Source »** : affiche le fichier YAML brut tel qu'enregistré, avec
  numéros de ligne (remplace l'ancienne vue JSON déréférencée, bien plus rapide à ouvrir).

### Modifié
- **Sélection des routes** repliée par défaut ; seuls les groupes ayant une sélection sauvegardée
  sont dépliés.
- Titres de blocs sans numéros (« Sélection des routes », « Paramètres des routes »,
  « Corps des requêtes »).

### Corrigé
- **Documentation — corps des réponses d'erreur manquant** : la sérialisation côté serveur
  confondait objets partagés et références circulaires ; les 254 réponses d'erreur affichent
  désormais leur schéma.
- **Appel manuel — « paramètres d'authentification incomplets »** : les champs d'auth, déplacés
  hors du formulaire, sont maintenant transmis explicitement.
- **Éditeur de corps (mode manuel)** : validation JSON tolérante à tout placeholder `{{…}}`
  (ex. `{{@champ}}`), plus de faux « JSON invalide ».

## [1.2.7] - 2026-10-19

### Ajouté
- **Vue Swagger — 3e mode « Simplifiée JSON »** : mêmes routes dépliables que la vue
  simplifiée, mais le corps de requête et les réponses sont affichés sous forme d'**exemple
  JSON généré depuis le schéma** (valeurs factices par type/format/enum), à la manière de
  l'onglet « Example Value » de Swagger.

## [1.2.6] - 2026-10-19

### Modifié
- **Livrable packagé** : l'exécutable généré inclut désormais le numéro de version dans son
  nom (ex. `VivAPI-Validator-1.2.6.exe`). Scripts `package` / `package:all` via
  `scripts/package.js`.

## [1.2.5] - 2026-10-19

### Modifié
- **Master password** (création d'une nouvelle config) : le mot de passe n'est plus stocké
  en clair dans le code ; seul son empreinte **SHA-256** est embarquée et comparée à la saisie.

## [1.2.4] - 2026-10-19

### Modifié
- **Premier lancement** : l'écran propose désormais uniquement l'**import d'une configuration**.
  La création d'une nouvelle configuration passe par un lien discret « Créer nouvelle config »
  protégé par un **master password**.

## [1.2.3] - 2026-10-19

### Ajouté
- **Sélecteur de langue dans la modale de connexion** (y compris au premier lancement) :
  le changement de langue re-rend immédiatement la vue affichée.

## [1.2.2] - 2026-10-19

### Ajouté
- **Premier lancement** : écran de choix entre **créer le compte super admin** ou
  **importer une configuration** existante (`.json`). Une configuration importée contenant
  un super admin connecte directement ; sinon l'écran de création est proposé.

## [1.2.1] - 2026-10-19

### Ajouté
- **Vue Swagger — bascule « Vue simplifiée / JSON »** : affichage structuré (par défaut) ou
  JSON brut de la spécification (déréférencée), coloré et copiable.

### Modifié
- **Vue Swagger — schémas enrichis** : descriptions de champs, énumérations complètes,
  structures imbriquées détaillées, contraintes (format, longueur, min/max…) et exemples
  affichés ; meilleure lisibilité des réponses d'erreur (message et structure attendue).
- Schéma **« Flux API Backoffice »** entièrement traduit en anglais (titre, sous-titre,
  légende, blocs et annotations).

## [1.2.0] - 2026-10-19

### Ajouté
- **Système de profils et de droits** (garde-fou côté client) : 5 profils — super admin,
  sous admin, développeur, QA, support. Connexion par mot de passe (haché SHA-256) avec
  question de récupération ; définition du super admin au premier lancement.
- **Page Administration** (super/sous admin) : matrice des droits par profil
  (specs, routes, scénarios, environnements), gestion des cibles API (ajout, **édition**,
  suppression), mots de passe des profils avec **indicateur « défini / non défini »**,
  import/export de la configuration.
  - Boutons **« tout cocher / tout décocher »** par section et, pour les routes, bascule
    **par méthode HTTP et par profil**.
  - **Sections repliables** (état mémorisé).
- **Connexion persistante 30 jours** (localStorage), conservée d'un onglet à l'autre.
- **Sélecteur de cibles API** (remplace la saisie d'URL libre) ; secret jamais stocké en prod.
- **Documentation : onglet « Swagger »** — vue de la spécification OpenAPI en **lecture seule**
  (endpoints par tag, méthodes colorées, paramètres, corps, réponses, schémas dépliables),
  sans aucun appel. Nouvel endpoint `GET /api/spec-parsed/:filename`.

### Modifié
- **Scénarios d'achat fusionnés** : les parcours « login » et « création de compte » sont
  réunis en un seul scénario (Achat complet, Achat produit, Panier seul, Panier seul par
  familyCode), avec une **case « Créer un compte »**. Les champs identifiant/mot de passe
  sont masqués lorsque cette case est cochée.
- **Validateur grisé hors connexion** (invite à se connecter) ; onglet « Administration »
  visible uniquement pour les administrateurs.
- **Page « Statut des APIs » mise en stand-by** et masquée de la navigation.

## [1.1.0] - 2026-10-15

### Ajouté
- **Scénarios d'achat** : trois modes d'exécution — **auto**, **semi-auto** (déroulé du
  catalogue avec choix à chaque étape) et **manuel**.
- **Parcours multi-familles** en mode auto : exploration récursive de toutes les familles
  parentes et enfants pour trouver un produit de la typologie demandée (open / daté / horodaté).
- **Scénarios « Panier seul »** (checkCart only, aucune vente créée), avec option de
  **suppression du panier** (`removeCart`) et re-vérification du panier après connexion (B2C).
- **Sélecteur d'environnement** (dev / préprod / prod) :
  - filtrage et réordonnancement des scénarios selon l'environnement ;
  - modale d'avertissement avant un scénario créant une vente (préprod) ;
  - vérification de cohérence URL / typologie.
- **Historique des 5 derniers tests** par cible, avec **favoris** (max 5, non écrasés),
  **export** et **import** de jeux de test (JSON).
- **Mémorisation chiffrée** du Client Secret (AES-GCM) en dev/préprod ; jamais en production.
- **Exécutable Windows autonome** (via `pkg`) : démarre le serveur et ouvre le navigateur,
  sans installation. Scripts `npm run package` / `package:all`. Voir `docs/DEPLOIEMENT.md`.
- Console API : affichage du **corps de la requête** en plus de la réponse.
- Persistance de la **sélection de routes** (mode manuel) par cible.
- Surlignage des champs d'authentification renseignés ; en-têtes uniformisés sur toutes les pages.

### Modifié
- Section « Paramètres des routes » et « Corps des requêtes » limitées aux routes sélectionnées.
- Les non-conformités de **pattern/format** sur une valeur présente, et les champs manquants
  **non requis** sur une réponse 2xx, sont classés en **avertissement** (non bloquant) et non
  plus en erreur ; nouvelle catégorie « conforme avec avertissements ».
- Messages de validation enrichis de la **valeur reçue** ; détail complet consultable
  (requête, réponse, erreurs, avertissements).
- Import de spec manuel masqué ; dernière version de la bibliothèque présélectionnée.

### Corrigé
- Chemins d'assets/données compatibles avec l'exécutable packagé.
- Rafraîchissement du picto de statut dans le sélecteur de scénarios.
- Divers correctifs d'ordre et d'affichage des étapes d'achat (B2C/B2B).

## [1.0.0] - 2026-09

### Ajouté
- Validateur de schéma OpenAPI/YAML avec authentification OAuth2 (`client_credentials`,
  scopes B2B/B2C) et comparaison des réponses au schéma attendu.
- Bibliothèque de specs embarquée (`spec-library/`), triée par version.
- Page « Statut des APIs » (test de la route token, identifiants via Bitwarden).
- Journalisation des appels avec masquage des secrets.
- Internationalisation FR / EN / IT / ES, page Documentation des flux.

[1.3.1]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.3.1
[1.3.0]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.3.0
[1.2.7]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.7
[1.2.6]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.6
[1.2.5]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.5
[1.2.4]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.4
[1.2.3]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.3
[1.2.2]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.2
[1.2.1]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.1
[1.2.0]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.2.0
[1.1.0]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.1.0
[1.0.0]: https://github.com/AdHoll/api-schema-validator/releases/tag/v1.0.0
