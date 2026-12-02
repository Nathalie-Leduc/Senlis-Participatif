// ══════════════════════════════════════════════════════════
// Réglages de la réserve de connexions PostgreSQL (recette du 02/12)
//
// La base de production est sur le plan DEV de Clever Cloud : 5
// connexions simultanées AU MAXIMUM. La réserve (pg.Pool) de l'API en
// ouvrait jusqu'à 10 par défaut. La page d'accueil lance plusieurs
// requêtes à la fois ; ajoutez un déploiement (ancienne et nouvelle
// instance en même temps) ou une session psql, et PostgreSQL refuse
// les connexions en trop → erreur 500 immédiate, sur des routes au
// hasard (parkings, total des participants…).
//
// Analogie : un guichet à 5 places. Plutôt que d'y envoyer 10 personnes
// dont 5 se font refouler, on les fait patienter dans la file : une
// requête attend qu'une connexion se libère (quelques millisecondes).
//
// DATABASE_POOL_MAX règle la taille de la réserve (2 sur le plan DEV,
// document 34 § 3.3) ; sans elle, 10 comme avant (développement, plan
// dédié à 75 connexions).
// ══════════════════════════════════════════════════════════

export const DEFAULT_POOL_MAX = 10;

/** Nombre entier de 1 à 100, ou null si la valeur est invalide */
export function parsePoolMax(value) {
  if (value === undefined || value === '') return DEFAULT_POOL_MAX;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

// ── Chiffrement de la liaison API ↔ base (S5-24 partie 2) ─
// La bibliothèque pg ne chiffre PAS si on ne le lui demande pas : sans
// réglage, les requêtes (emails, réponses aux enquêtes…) circulaient en
// clair entre l'API et PostgreSQL, sur le réseau de l'hébergeur.
// Diagnostic du 02/12 : la base de Clever Cloud accepte TLS 1.3, mais
// son certificat n'est pas signé par une autorité publique
// (« certificate verify failed »).
//
// DATABASE_SSL :
//   (absent)  → pas de chiffrement (développement, base locale)
//   "require" → chiffré, certificat NON vérifié. Protège contre
//               l'écoute ; pas contre un faux serveur. C'est le mode
//               « require » de psql — et ce que fait déjà pg_dump.
//   "verify"  → chiffré ET certificat vérifié avec l'autorité donnée
//               dans DATABASE_SSL_CA (certificat PEM). Le niveau visé
//               si Clever Cloud fournit son certificat d'autorité.
//
// Analogie : « require », c'est une enveloppe opaque remise à un
// facteur qu'on ne vérifie pas ; « verify », la même enveloppe, remise
// seulement après avoir contrôlé la carte du facteur.
export const DATABASE_SSL_MODES = ['require', 'verify'];

/** Option « ssl » de pg, ou undefined (pas de chiffrement) */
export function sslOptions(env = process.env) {
  if (env.DATABASE_SSL === 'require') return { rejectUnauthorized: false };
  if (env.DATABASE_SSL === 'verify') {
    // Dans une variable d'environnement, les retours à la ligne du PEM
    // sont souvent écrits « \n » : on les remet en vrais retours
    return { rejectUnauthorized: true, ca: env.DATABASE_SSL_CA?.replace(/\\n/g, '\n') };
  }
  return undefined;
}

export function poolOptions(env = process.env, connectionString) {
  return {
    connectionString,
    ssl: sslOptions(env),
    max: parsePoolMax(env.DATABASE_POOL_MAX) ?? DEFAULT_POOL_MAX,
    // Une connexion inutilisée depuis 10 s est rendue à la base : sur
    // le plan DEV, chaque place compte (sauvegarde, psql, déploiement)
    idleTimeoutMillis: 10_000,
    // File d'attente : au-delà de 10 s sans connexion libre, on
    // abandonne avec une erreur claire plutôt que d'attendre sans fin
    connectionTimeoutMillis: 10_000,
  };
}
