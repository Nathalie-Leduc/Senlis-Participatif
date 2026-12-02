// ══════════════════════════════════════════════════════════
// Validation de la configuration — S5-10
//
// email.js ne connaît ni Mailtrap ni Brevo (c'est le but depuis
// le début : la bascule dev → prod = changer le .env, zéro ligne
// de code) — mais ça veut aussi dire que RIEN n'empêchait de
// déployer en production tout en pointant encore vers Mailtrap
// par erreur, ou avec un SMTP_PASS resté vide : l'app démarrerait
// quand même, et les emails échoueraient silencieusement (voir
// le try/catch de sendEmail(), qui logue sans jamais bloquer).
//
// validateEnv() est une fonction PURE (elle reçoit l'environnement
// en paramètre plutôt que de lire process.env directement) —
// justement pour être facile à tester avec de faux environnements,
// sans avoir à manipuler de vraies variables globales dans les tests.
// ══════════════════════════════════════════════════════════
import { databaseUrl } from './databaseUrl.js';
import { backupConfig } from '../services/backup.js';
import { parsePoolMax, DATABASE_SSL_MODES } from './poolOptions.js';

export function validateEnv(env = process.env) {
  const errors = [];
  const isProd = env.NODE_ENV === 'production';

  // S5-22 : chez Clever Cloud, la base reliée fournit POSTGRESQL_ADDON_URI
  if (!databaseUrl(env)) {
    errors.push('DATABASE_URL manquant (ou POSTGRESQL_ADDON_URI chez Clever Cloud)');
  }

  // Recette du 02/12 : taille de la réserve de connexions (plan DEV)
  if (parsePoolMax(env.DATABASE_POOL_MAX) === null) {
    errors.push('DATABASE_POOL_MAX doit être un nombre entier de 1 à 100 (2 sur le plan DEV de Clever Cloud)');
  }

  // S5-24 partie 2 : chiffrement de la liaison avec la base
  if (env.DATABASE_SSL && !DATABASE_SSL_MODES.includes(env.DATABASE_SSL)) {
    errors.push(`DATABASE_SSL doit valoir ${DATABASE_SSL_MODES.join(' ou ')}`);
  }
  if (env.DATABASE_SSL === 'verify' && !env.DATABASE_SSL_CA?.includes('BEGIN CERTIFICATE')) {
    errors.push('DATABASE_SSL=verify exige DATABASE_SSL_CA (le certificat d\'autorité, au format PEM)');
  }

  if (!env.JWT_SECRET || env.JWT_SECRET === 'REMPLACER_PAR_64_CARACTERES_ALEATOIRES') {
    errors.push('JWT_SECRET manquant ou toujours à sa valeur d\'exemple (.env.example)');
  }

  // Les vérifications suivantes ne bloquent qu'en PRODUCTION : en
  // dev, Mailtrap/localhost sont des choix normaux, pas des erreurs.
  if (isProd) {
    // S5R2-08 partie 3 (OWASP A04 — cryptographie) : le JWT est signé
    // en HS256. Un secret court (« secret », « senlis2026 ») se devine
    // hors ligne à partir d'un seul jeton intercepté, et permet alors
    // de fabriquer un jeton ADMIN. 32 caractères au moins (256 bits),
    // tirés au hasard : openssl rand -hex 32 en donne 64.
    if (env.JWT_SECRET && env.JWT_SECRET.length < 32) {
      errors.push('JWT_SECRET trop court en production (32 caractères au moins — générer avec : openssl rand -hex 32)');
    }

    if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) {
      errors.push('SMTP_HOST/SMTP_USER/SMTP_PASS doivent être renseignés en production (bascule Brevo)');
    } else if (env.SMTP_HOST.includes('mailtrap')) {
      errors.push('SMTP_HOST pointe encore vers Mailtrap — remplacer par Brevo (smtp-relay.brevo.com) avant la mise en production');
    }

    if (!env.CLIENT_URL || env.CLIENT_URL.includes('localhost')) {
      errors.push('CLIENT_URL pointe encore vers localhost en production — les liens dans les emails seraient inutilisables');
    }

    // S5-23 : sauvegarde nocturne activée → sa configuration est
    // vérifiée DÈS LE DÉMARRAGE. Sinon, une variable oubliée ne se
    // verrait qu'à 2 h 47, dans un journal que personne ne lit.
    if (env.SENLIS_BACKUP_CRON === 'true') {
      errors.push(...backupConfig(env).errors);
    }
  }

  return errors;
}

/**
 * @throws {Error} Si la configuration est invalide — message listant
 * TOUS les problèmes trouvés d'un coup, pas juste le premier, pour
 * éviter à qui déploie de corriger un problème à la fois en relançant
 * dix fois de suite.
 */
// ── Avertissements (S5-24) ───────────────────────────────
// Ce qui n'empêche pas de démarrer, mais mérite d'être lu dans les
// journaux. Né d'un vrai incident (02/12/2026) : la variable avait été
// saisie « SENLIS_BACKUP_CRO », sans le N final. Le garde-fou de
// clevercloud/backup.sh a donc cru que la sauvegarde était désactivée
// VOLONTAIREMENT, et s'est tu toute une nuit.
//
// Analogie : le correcteur d'orthographe ne bloque pas l'envoi de la
// lettre, mais souligne en rouge le mot qu'il ne connaît pas.

// Toutes les variables de ces deux familles que le code lit vraiment
export const KNOWN_PREFIXED_VARS = [
  'SENLIS_PURGE_CRON',
  'SENLIS_BACKUP_CRON',
  'BACKUP_S3_ENDPOINT',
  'BACKUP_S3_REGION',
  'BACKUP_S3_BUCKET',
  'BACKUP_S3_ACCESS_KEY_ID',
  'BACKUP_S3_SECRET_ACCESS_KEY',
  'BACKUP_PASSPHRASE',
  'BACKUP_RETENTION_DAYS',
  'BACKUP_PG_DUMP',
];

export function envWarnings(env = process.env) {
  const warnings = [];

  // 1. Une variable de nos familles que le code ne connaît pas :
  //    presque toujours une faute de frappe
  for (const name of Object.keys(env)) {
    if (/^(SENLIS_|BACKUP_)/.test(name) && !KNOWN_PREFIXED_VARS.includes(name)) {
      warnings.push(`Variable inconnue « ${name} » : faute de frappe ? (attendues : ${KNOWN_PREFIXED_VARS.filter((v) => v.startsWith(name.split('_')[0])).join(', ')})`);
    }
  }

  // 2. Un Cellar est relié (il ne sert qu'aux sauvegardes), mais la
  //    sauvegarde nocturne n'est pas activée
  if (env.NODE_ENV === 'production' && env.CELLAR_ADDON_HOST && env.SENLIS_BACKUP_CRON !== 'true') {
    warnings.push('Un Cellar est relié, mais la sauvegarde nocturne est désactivée : SENLIS_BACKUP_CRON="true" manque (document 34 § 6 bis.2)');
  }

  // 3. S5-24 partie 2 : en production, la liaison avec la base doit
  //    être chiffrée (document 34 § 6 ter.3)
  if (env.NODE_ENV === 'production' && !env.DATABASE_SSL) {
    warnings.push('Liaison avec la base NON chiffrée : DATABASE_SSL="require" manque (document 34 § 6 ter.3)');
  }

  return warnings;
}

export function assertValidEnv(env = process.env, warn = console.warn) {
  const errors = validateEnv(env);
  if (errors.length > 0) {
    throw new Error(`Configuration invalide :\n- ${errors.join('\n- ')}`);
  }
  // Démarrage autorisé, mais on signale ce qui semble anormal
  for (const warning of envWarnings(env)) warn(`⚠️  ${warning}`);
}
