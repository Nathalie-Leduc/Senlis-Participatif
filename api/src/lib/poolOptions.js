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

export function poolOptions(env = process.env, connectionString) {
  return {
    connectionString,
    max: parsePoolMax(env.DATABASE_POOL_MAX) ?? DEFAULT_POOL_MAX,
    // Une connexion inutilisée depuis 10 s est rendue à la base : sur
    // le plan DEV, chaque place compte (sauvegarde, psql, déploiement)
    idleTimeoutMillis: 10_000,
    // File d'attente : au-delà de 10 s sans connexion libre, on
    // abandonne avec une erreur claire plutôt que d'attendre sans fin
    connectionTimeoutMillis: 10_000,
  };
}
