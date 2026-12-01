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

export function validateEnv(env = process.env) {
  const errors = [];
  const isProd = env.NODE_ENV === 'production';

  // S5-22 : chez Clever Cloud, la base reliée fournit POSTGRESQL_ADDON_URI
  if (!databaseUrl(env)) {
    errors.push('DATABASE_URL manquant (ou POSTGRESQL_ADDON_URI chez Clever Cloud)');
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
export function assertValidEnv(env = process.env) {
  const errors = validateEnv(env);
  if (errors.length > 0) {
    throw new Error(`Configuration invalide :\n- ${errors.join('\n- ')}`);
  }
}
