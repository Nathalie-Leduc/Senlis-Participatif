# API — Senlis Participatif

> Express 5 + Prisma 7 + PostgreSQL. API REST versionnée (`/api/v1`), stateless (JWT). Documentation OpenAPI/Swagger : prévue, pas encore publiée — les routes sont listées dans le cahier des charges (dépôt docs, document 01, §9).

## Démarrage

```bash
npm install
cp .env.example .env          # puis compléter ↓
npx prisma migrate dev        # crée/synchronise la BDD
npm run seed                  # données de démonstration
npm run dev                   # http://localhost:3000 (rechargement auto)
```

La BDD tourne via le `docker-compose.yml` racine (`docker compose up -d postgres`) ou un PostgreSQL installé localement.

## Production (S5A-08)

- `prisma` et `dotenv` sont des dépendances **de production** : `prisma generate` (postinstall) et `prisma migrate deploy` s'exécutent sur l'hébergeur, où les devDependencies ne sont pas installées.
- `TRUST_PROXY` : nombre d'intermédiaires de confiance devant l'API (défaut : `1` en production, `0` sinon) — indispensable pour que le rate limiting voie l'IP réelle des visiteurs.
- Les images (`/uploads/…`) sont servies avec `Cross-Origin-Resource-Policy: same-site`, pour être affichables depuis le domaine du site.
- Image Docker (dev) : `docker build -f api/Dockerfile .` depuis la **racine** (lockfile unique du monorepo), utilisateur non-root.

### Chez Clever Cloud (S5-22)

Procédure pas à pas : **document 34** du dépôt docs. L'API est une application **Node.js** déployée depuis la **racine** du dépôt (fichier verrou unique, `overrides` compris) :

| Variable | Valeur | Pourquoi |
|---|---|---|
| `CC_NODE_BUILD_TOOL` | `npm-ci` | Installe exactement le `package-lock.json` |
| `CC_RUN_COMMAND` | `npm run start --workspace api` | Démarre l'API depuis le monorepo |
| `CC_PRE_RUN_HOOK` | `npm run migrate:deploy --workspace api` | Migrations appliquées **avant** chaque démarrage ; en cas d'échec, l'ancienne version reste en ligne |
| `CC_FS_BUCKET` | `/api/uploads:<hôte du FS Bucket>` | Le disque d'une application est effacé à chaque déploiement : les images des propositions vivent dans un FS Bucket |
| `DATABASE_SSL` | `require` | Chiffre la liaison API ↔ base (S5-24). `require` : chiffré, certificat non vérifié (celui de Clever Cloud n'est pas signé par une autorité publique) ; `verify` : vérifié avec `DATABASE_SSL_CA` (certificat d'autorité PEM). Absent : en clair (développement), avec un avertissement au démarrage en production. S'applique aussi à la sauvegarde |
| `DATABASE_POOL_MAX` | `2` | Connexions simultanées de l'API à la base (10 par défaut). **2 sur le plan DEV de Clever Cloud**, limité à 5 connexions au total : au-delà, PostgreSQL refuse et l'API répond 500. Les requêtes en trop attendent leur tour |
| `SENLIS_PURGE_CRON` | `true` | Active la purge RGPD nocturne (`clevercloud/cron.json` → `clevercloud/purge.sh`, 3 h 17 UTC) |
| `SENLIS_BACKUP_CRON` | `true` | Active la sauvegarde nocturne (`clevercloud/backup.sh`, 2 h 47 UTC) — voir « Sauvegardes » ci-dessous ; sa configuration est vérifiée au démarrage |
| `DATABASE_URL` | *(rien à saisir)* | La base reliée fournit `POSTGRESQL_ADDON_URI`, lue à défaut (`src/lib/databaseUrl.js`) |

Node **24** partout (`engines` du `package.json` racine, CI, Clever Cloud). Secrets neufs : `npm run secrets`.

## Variables d'environnement

| Variable | Exemple | Rôle |
|---|---|---|
| `DATABASE_URL` | `postgresql://senlis:secret@localhost:5432/senlis` | Connexion PostgreSQL (Prisma) — à défaut, `POSTGRESQL_ADDON_URI` (Clever Cloud) |
| `PORT` | `3000` | Port de l'API |
| `CLIENT_URL` | `http://localhost:5173` | Origine autorisée (CORS) + base des liens email |
| `JWT_SECRET` | *(64 caractères aléatoires)* | Signature des jetons — **jamais commité** |
| `JWT_EXPIRES_IN` | `7h` | Durée de vie d'une session |
| `SMTP_HOST` | `sandbox.smtp.mailtrap.io` (dev) / `smtp-relay.brevo.com` (prod) | Serveur d'envoi |
| `SMTP_PORT` | `2525` (dev) / `587` (prod) | Port SMTP |
| `SMTP_USER` / `SMTP_PASS` | *(fournis par Mailtrap / Brevo)* | Identifiants SMTP |
| `EMAIL_FROM` | `Senlis Participatif <no-reply@…>` | Expéditeur affiché |
| `TOKEN_TTL_MINUTES` | `60` | Durée de vie des jetons email |
| `AZURE_SPEECH_KEY` | *(clé 1 de la ressource Speech F0)* | Facultatif — voix naturelles de la lecture au survol (S5R2-07). Vide : voix de l'appareil seulement. **Jamais commitée** |
| `AZURE_SPEECH_REGION` | `francecentral` | Région de la ressource Azure |
| `AZURE_SPEECH_MONTHLY_CHARS` | `450000` | Facultatif — garde-fou mensuel avant de repasser sur les voix de l'appareil |

> 📧 **Dev = Mailtrap** (tout email est capturé, rien ne part réellement) · **Prod = Brevo** (SPF/DKIM configurés sur le domaine). Le code ne change pas : seul le `.env` change.

## Scripts

| Commande | Effet |
|---|---|
| `npm run dev` | Serveur avec rechargement (`node --watch`) |
| `npm start` | Serveur production |
| `npm run seed` | Injecte les données de démo (`prisma/seed.js`) |
| `npm run seed:prod` | Données réelles de production (admin, proposition, enquête) |
| `npm run seed:demo` | **Développement seulement** : 20 citoyen·nes fictifs aux profils variés (centre, chaque quartier, autres villes, travail) répondent aux enquêtes ouvertes et votent — options `--enquete <slug>`, `--nombre N`, `--sans-votes`, `--supprimer` (efface tout ce qui est démo) |
| `npm run backup` | Sauvegarde chiffrée de la base et des images vers le stockage S3 (S5-23) ; `-- --list`, `-- --download <clé>`, `-- --decrypt <fichier.enc>` pour restaurer |
| `npm run purge` | Purge RGPD : comptes inactifs (3 ans, après deux avertissements) et jetons expirés — `-- --dry-run` pour simuler ; lancée chaque nuit en production (`clevercloud/cron.json`) |
| `npm run secrets` | Affiche des secrets neufs pour la production (`JWT_SECRET`, mot de passe admin) — rien n'est écrit sur le disque |
| `npm run migrate:deploy` | Applique les migrations en production (lancé par Clever Cloud avant chaque démarrage) |
| `npm test` | Tests d'intégration Vitest + Supertest (BDD de test jetable) |
| `npm run lint` | ESLint |
| `npx prisma migrate dev` | Nouvelle migration en dev (base uniquement) |
| `npx prisma generate` | Régénère le client Prisma — **obligatoire après chaque migration** : depuis Prisma 7, `migrate dev` ne le fait plus |
| `npm run migrate:test` | Applique les migrations à la base de test |
| `npx prisma migrate deploy` | Applique les migrations **telles qu'écrites**, sans en générer — à utiliser pour une migration écrite à la main (ex. `survey_engine_v2`, qui déplace des données) |
| `npx prisma studio` | Explorateur visuel de la BDD |

## Architecture

```
src/
├── routes/        Déclaration des endpoints (auth, proposals, surveys, comments)
├── middlewares/   auth (JWT) · isAdmin · validate (Zod) · rateLimiter · errorHandler
├── controllers/   Logique métier — ne voient que des données déjà validées
├── services/      email.js (Nodemailer) · token.js (hash des jetons) · stats.js (agrégats)
├── validators/    Schémas Zod (réutilisés par les tests)
└── prisma/        schema.prisma · migrations/ · seed.js
```

**Chaîne d'une requête** : `Helmet/CORS → rate limit → auth (si protégée) → validate (Zod) → contrôleur → Prisma → PostgreSQL`. Toute règle métier critique est doublée d'une contrainte en base (unicité du vote, unicité de la réponse d'enquête) : le client peut mentir, l'API vérifie, la base garantit.

## Voix naturelles — relais Azure (S5R2-07)

`GET /api/v1/tts` (public) : `{ enabled, voices, rates }` — les voix naturelles sont-elles disponibles ?
`POST /api/v1/tts` (public) : `{ text, voice, rate }` → `audio/mpeg`.

- La clé Azure ne quitte jamais le serveur ; le texte est envoyé à Azure (région France Central) dans un document SSML échappé, et n'est jamais écrit dans les journaux.
- Cache en mémoire (~300 textes, ~30 Mo) : en-tête `X-TTS-Cache: HIT|MISS`.
- Limites : 600 caractères par texte, 40 lectures par minute et par IP, garde-fou mensuel (`AZURE_SPEECH_MONTHLY_CHARS`).
- Indisponible (pas de clé, quota, panne, délai de 8 s) : `503 TTS_UNAVAILABLE` — le client lit alors avec la voix de l'appareil. Erreur « attendue » : `err.expose = true` garde son code dans `errorHandler` (les autres 5xx restent masqués).
- Procédure de création de la ressource et de surveillance du quota : document 33 de la documentation.

## Sauvegardes (S5-23)

Sur un plan PostgreSQL **dédié**, Clever Cloud sauvegarde déjà la base chaque jour et garde ces copies 7 jours ; sur le plan **DEV** (gratuit, celui de la production au 01/12/2026), **il n'en fait aucune**. `npm run backup` (chaque nuit, 2 h 47 UTC, **avant** la purge) y ajoute une copie **hors de la base**, gardée **30 jours** :

1. `pg_dump --format=plain --compress=6 --clean --if-exists --no-subscriptions --schema=public` copie la base en SQL compressé (le format « custom » lit la table système `pg_database`, interdite sur le plan DEV ; le schéma `public` seulement, sans les extensions préinstallées par Clever Cloud, que seul un super-utilisateur pourrait recréer, ni les tables de configuration de ces extensions comme `spatial_ref_sys` de PostGIS, repérées dans `pg_extension` et exclues), et `tar` archive `uploads/` (le FS Bucket ne garde ses propres copies que 72 h) ;
2. chaque fichier est **chiffré** (AES-256-GCM, clé tirée de `BACKUP_PASSPHRASE` par scrypt, `src/lib/backupCrypto.js`) : le stockage ne voit jamais de données lisibles, et un fichier abîmé ou trafiqué est refusé au déchiffrement ;
3. puis il est envoyé vers un **stockage S3 séparé** : Cellar (Clever Cloud), ou tout service compatible S3 ;
4. les copies de plus de 30 jours sont effacées, **jamais les 7 plus récentes** (si les sauvegardes s'arrêtaient sans qu'on le remarque, la règle des 30 jours finirait sinon par tout effacer), et seulement après un envoi réussi.

| Variable | Exemple | Rôle |
|---|---|---|
| `BACKUP_S3_BUCKET` | `senlis-sauvegardes` | Nom du bucket (à créer, **privé**) |
| `BACKUP_PASSPHRASE` | *(48 caractères, `npm run secrets`)* | Clé de chiffrement — **à garder dans un gestionnaire de mots de passe** : sans elle, aucune sauvegarde n'est lisible |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | `https://cellar-c2.services.clever-cloud.com` | Inutiles si un Cellar est **relié** à l'application (lus dans `CELLAR_ADDON_HOST`, `CELLAR_ADDON_KEY_ID`, `CELLAR_ADDON_KEY_SECRET`) |
| `BACKUP_RETENTION_DAYS` | `30` | Facultatif, de 7 à 365 |
| `BACKUP_PG_DUMP` | `/usr/lib/postgresql/16/bin/pg_dump` | Facultatif : un autre `pg_dump`, si celui de la machine est plus ancien que le serveur |

**Restaurer** (procédure complète : document 34 § 6 bis) — depuis l'ordinateur, avec les variables de sauvegarde dans `api/.env` le temps de l'opération :

```bash
npm run backup --prefix api -- --list                        # choisir une date
npm run backup --prefix api -- --download postgres/senlis-2026-12-02T02-47-00Z.sql.gz.enc
gunzip -c api/senlis-2026-12-02T02-47-00Z.sql.gz | psql -v ON_ERROR_STOP=1 "<adresse de la base>"
```

> 🔒 **RGPD** : un compte supprimé (par la personne ou par la purge) reste au plus 30 jours dans les sauvegardes, qui ne servent qu'à restaurer après un incident. Après une restauration, relancer `npm run purge`. **Limite connue** : un compte supprimé à la demande de son titulaire entre la date de la copie et la restauration réapparaîtrait, car l'API n'en garde volontairement aucune trace (registre des traitements, document 22).

## Conventions

- Réponses d'erreur normalisées : `{ "error": { "code", "message", "details?" } }`
- Codes utilisés : `400` validation · `401` non authentifié · `403` interdit · `404` introuvable · `409` conflit d'unicité (déjà voté / déjà répondu) · `429` rate limit
- Tout nouvel endpoint = schéma Zod + test d'intégration dans la même PR (+ bloc OpenAPI quand la documentation Swagger sera en place)

## RGPD — droits et durées de conservation

**Accès et portabilité** — `GET /api/v1/auth/me/export` : fichier JSON avec le compte, le profil déclaré, les votes et les réponses (libellés lisibles), sans aucun secret (ni empreinte de mot de passe, ni jeton).

**Durées de conservation** — `npm run purge` (une fois par jour en production) :
- jetons email et codes 2FA : effacés 24 h après expiration ou utilisation ;
- comptes citoyens sans connexion depuis 3 ans : **deux emails** d'avertissement — le premier 30 jours avant, le second (« dernier rappel », S5R2-09) 7 jours avant — puis suppression si toujours aucune connexion. Jamais de suppression sans les deux avertissements effectivement envoyés (échec SMTP → retenté au passage suivant), ni moins de 7 jours après le dernier rappel ; une connexion annule les deux. Les comptes ADMIN et EDITOR ne sont jamais supprimés automatiquement ;
- journal des actions d'administration (`AdminAuditLog`) : 6 mois ;
- compteurs d'essais de connexion (`LoginThrottle`, S5R-13b) : une heure.

## Sécurité de l'authentification (S5A-06)

- **Code 2FA** : 5 essais au plus par code, puis il faut se reconnecter.
- **Sessions révocables** : `User.tokenVersion`, recopié dans le JWT (`tv`) ; changer ou réinitialiser son mot de passe l'incrémente → toutes les autres sessions tombent (`401 SESSION_REVOKED`). `PUT /auth/me/password` renvoie un nouveau jeton pour la session courante.
- **Domaine de l'email vérifié par DNS** (S5R-02b, `src/lib/emailDomain.js`) à l'inscription, au changement d'email et au renvoi du lien : refus seulement si c'est certain, acceptation en cas de panne DNS. Dans les tests, le DNS est simulé (`dnsMock` dans `tests/setup.js`).
- **Mot de passe exigé** pour changer d'email (`currentPassword`) et pour supprimer son compte (`DELETE /auth/me`, corps `{ password }`).
- **Politique des mots de passe CNIL + NIST** (S5R-13b, document 21 § 8.5, `src/lib/passwordPolicy.js`) : 15 à 128 caractères comptés en caractères Unicode après normalisation NFC, **aucune règle de composition** ; refus motivé des mots de passe courants (liste locale `src/lib/data/mots-de-passe-courants.txt`, ~5 500 mots de passe de 15 caractères et plus tirés des listes publiques SecLists, licence MIT — à régénérer une fois par an avec `node scripts/build-password-blocklist.mjs`), des suites de touches et répétitions, et des mots de passe qui reprennent le nom du site, l'adresse email ou le pseudo. Appliquée à l'inscription, au changement et à la réinitialisation ; les comptes existants gardent leur mot de passe.
- **10 essais par heure et par compte** (S5R-13b, `src/services/loginThrottle.js`) : au 10e mot de passe faux, connexion suspendue jusqu'à la fin de l'heure (`429 ACCOUNT_THROTTLED`), même avec le bon mot de passe ; email d'alerte au titulaire (sans lien) ; « Mot de passe oublié » lève le blocage. Les adresses inconnues sont comptées pareil (anti-énumération). Table `LoginThrottle` : empreinte HMAC de l'adresse, jamais l'adresse en clair. S'ajoute à la limite par adresse IP.
- **Rappel annuel pour l'équipe** (S5R-13b) : `passwordRenewalDue` dans `/auth/login`, `/auth/2fa/verify` et `/auth/me`, vrai pour un compte ADMIN ou EDITOR dont le mot de passe a plus d'un an (`User.passwordChangedAt`, à défaut `createdAt`). Un rappel, jamais un blocage ; jamais pour les citoyens.
- **Journal d'administration** : connexions admin, changements de rôle, création/modification/suppression de propositions et d'enquêtes (`src/services/audit.js`), consultable dans Prisma Studio.

Logique : `src/services/retention.js` · tests : `tests/retention.test.js`.

**Effacement à la demande**

`DELETE /api/v1/auth/me` : votes **supprimés** (cascade), propositions/commentaires/réponses d'enquête **anonymisés** (`SetNull`) — les statistiques agrégées survivent au départ d'un compte. Détail : voir le dictionnaire de données dans le dépôt de docs.
