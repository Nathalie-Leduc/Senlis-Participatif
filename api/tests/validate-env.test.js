// ══════════════════════════════════════════════════════════
// Tests — validateEnv (S5-10)
// ══════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { databaseUrl } from '../src/lib/databaseUrl.js';
import { validateEnv, assertValidEnv, envWarnings } from '../src/lib/validateEnv.js';

const VALID_DEV_ENV = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_SECRET: 'un-secret-suffisamment-long-et-aleatoire',
  SMTP_HOST: 'sandbox.smtp.mailtrap.io',
  SMTP_USER: 'test',
  SMTP_PASS: 'test',
  CLIENT_URL: 'http://localhost:5173',
};

const VALID_PROD_ENV = {
  ...VALID_DEV_ENV,
  NODE_ENV: 'production',
  SMTP_HOST: 'smtp-relay.brevo.com',
  SMTP_USER: 'contact@senlis-participatif.fr',
  SMTP_PASS: 'une-vraie-cle-smtp-brevo',
  CLIENT_URL: 'https://senlis-participatif.fr',
  DATABASE_SSL: 'require', // S5-24 partie 2
};

describe('validateEnv — environnement de développement', () => {
  it('ne remonte aucune erreur pour une config de dev complète (Mailtrap/localhost acceptés)', () => {
    expect(validateEnv(VALID_DEV_ENV)).toEqual([]);
  });

  it('Mailtrap et localhost ne sont PAS des erreurs en dev (seulement en prod)', () => {
    const errors = validateEnv({ ...VALID_DEV_ENV, SMTP_HOST: 'sandbox.smtp.mailtrap.io', CLIENT_URL: 'http://localhost:5173' });
    expect(errors).toEqual([]);
  });
});

describe('validateEnv — variables toujours requises, dev comme prod', () => {
  it('signale DATABASE_URL manquant', () => {
    const { DATABASE_URL, ...rest } = VALID_DEV_ENV;
    expect(validateEnv(rest).some((e) => e.includes('DATABASE_URL'))).toBe(true);
  });

  it('signale JWT_SECRET manquant', () => {
    const { JWT_SECRET, ...rest } = VALID_DEV_ENV;
    expect(validateEnv(rest).some((e) => e.includes('JWT_SECRET'))).toBe(true);
  });

  it("signale JWT_SECRET resté à sa valeur d'exemple", () => {
    const errors = validateEnv({ ...VALID_DEV_ENV, JWT_SECRET: 'REMPLACER_PAR_64_CARACTERES_ALEATOIRES' });
    expect(errors.some((e) => e.includes('JWT_SECRET'))).toBe(true);
  });
});

describe('validateEnv — production uniquement (la bascule Brevo, S5-10)', () => {
  it('ne remonte aucune erreur pour une config de prod complète et correcte', () => {
    expect(validateEnv(VALID_PROD_ENV)).toEqual([]);
  });

  it('accepte POSTGRESQL_ADDON_URI à la place de DATABASE_URL (Clever Cloud, S5-22)', () => {
    const { DATABASE_URL, ...withoutUrl } = VALID_PROD_ENV;
    void DATABASE_URL;
    expect(validateEnv({ ...withoutUrl, POSTGRESQL_ADDON_URI: 'postgresql://u:p@h:5432/db' })).toEqual([]);
    expect(validateEnv(withoutUrl).some((e) => e.includes('DATABASE_URL manquant'))).toBe(true);
  });

  it('signale un JWT_SECRET trop court en production (OWASP A04)', () => {
    const errors = validateEnv({ ...VALID_PROD_ENV, JWT_SECRET: 'senlis2026' });
    expect(errors.some((e) => e.includes('JWT_SECRET trop court'))).toBe(true);
    // En dev, un secret court reste accepté (rien à protéger)
    expect(validateEnv({ ...VALID_DEV_ENV, JWT_SECRET: 'senlis2026' })).toEqual([]);
  });

  it('signale un SMTP manquant en production', () => {
    const { SMTP_HOST, SMTP_USER, SMTP_PASS, ...rest } = VALID_PROD_ENV;
    expect(validateEnv(rest).some((e) => e.includes('SMTP'))).toBe(true);
  });

  it("signale explicitement un SMTP_HOST resté sur Mailtrap en production — l'oubli exact que ce ticket doit empêcher", () => {
    const errors = validateEnv({ ...VALID_PROD_ENV, SMTP_HOST: 'sandbox.smtp.mailtrap.io' });
    expect(errors.some((e) => e.includes('Mailtrap'))).toBe(true);
  });

  it('signale un CLIENT_URL resté sur localhost en production', () => {
    const errors = validateEnv({ ...VALID_PROD_ENV, CLIENT_URL: 'http://localhost:5173' });
    expect(errors.some((e) => e.includes('CLIENT_URL'))).toBe(true);
  });
});

describe('assertValidEnv', () => {
  it('ne lève rien pour une configuration valide', () => {
    expect(() => assertValidEnv(VALID_PROD_ENV)).not.toThrow();
  });

  it('lève une erreur listant TOUS les problèmes à la fois, pas un seul', () => {
    const { JWT_SECRET, ...incomplete } = VALID_PROD_ENV;
    try {
      assertValidEnv({ ...incomplete, SMTP_HOST: 'sandbox.smtp.mailtrap.io' });
      expect.fail('assertValidEnv aurait dû lever une erreur');
    } catch (err) {
      expect(err.message).toContain('JWT_SECRET');
      expect(err.message).toContain('Mailtrap');
    }
  });
});

describe('databaseUrl (S5-22)', () => {
  it('DATABASE_URL en priorité, sinon POSTGRESQL_ADDON_URI (Clever Cloud)', () => {
    expect(databaseUrl({ DATABASE_URL: 'a', POSTGRESQL_ADDON_URI: 'b' })).toBe('a');
    expect(databaseUrl({ POSTGRESQL_ADDON_URI: 'b' })).toBe('b');
    expect(databaseUrl({ DATABASE_URL: '', POSTGRESQL_ADDON_URI: 'b' })).toBe('b');
    expect(databaseUrl({})).toBeUndefined();
  });
});

describe('validateEnv — sauvegarde nocturne (S5-23)', () => {
  const BACKUP_OK = {
    SENLIS_BACKUP_CRON: 'true',
    CELLAR_ADDON_HOST: 'cellar-c2.services.clever-cloud.com',
    CELLAR_ADDON_KEY_ID: 'cle',
    CELLAR_ADDON_KEY_SECRET: 'secret',
    BACKUP_S3_BUCKET: 'senlis-sauvegardes',
    BACKUP_PASSPHRASE: 'x'.repeat(48),
  };

  it('activée et complète (Cellar relié) : aucune erreur', () => {
    expect(validateEnv({ ...VALID_PROD_ENV, ...BACKUP_OK })).toEqual([]);
  });

  it('activée sans phrase secrète ni bucket : le démarrage le signale', () => {
    const errors = validateEnv({ ...VALID_PROD_ENV, SENLIS_BACKUP_CRON: 'true' });
    expect(errors.join('\n')).toMatch(/BACKUP_PASSPHRASE/);
    expect(errors.join('\n')).toMatch(/BACKUP_S3_BUCKET/);
  });

  it('non activée (application Static, développement) : rien n\'est exigé', () => {
    expect(validateEnv(VALID_PROD_ENV)).toEqual([]);
  });
});

describe('envWarnings — ce qui démarre mais mérite d\'être lu (S5-24)', () => {
  it('variable mal orthographiée (incident du 02/12) : signalée avec les noms attendus', () => {
    const [warning] = envWarnings({ ...VALID_PROD_ENV, SENLIS_BACKUP_CRO: 'true' });
    expect(warning).toMatch(/Variable inconnue « SENLIS_BACKUP_CRO »/);
    expect(warning).toContain('SENLIS_BACKUP_CRON');
  });

  it('Cellar relié mais sauvegarde nocturne non activée : signalé en production', () => {
    const warnings = envWarnings({ ...VALID_PROD_ENV, CELLAR_ADDON_HOST: 'cellar-c2.services.clever-cloud.com' });
    expect(warnings.join('\n')).toMatch(/SENLIS_BACKUP_CRON="true" manque/);
  });

  it('configuration normale (ou site Static sans Cellar) : aucun avertissement', () => {
    expect(envWarnings(VALID_PROD_ENV)).toEqual([]);
    expect(envWarnings({ ...VALID_PROD_ENV, SENLIS_PURGE_CRON: 'true', SENLIS_BACKUP_CRON: 'true', CELLAR_ADDON_HOST: 'h', BACKUP_S3_BUCKET: 'b', BACKUP_PASSPHRASE: 'x'.repeat(48) })).toEqual([]);
  });

  it('assertValidEnv démarre quand même, et écrit l\'avertissement dans les journaux', () => {
    const lines = [];
    expect(() => assertValidEnv({ ...VALID_PROD_ENV, SENLIS_BACKUP_CRO: 'true' }, (l) => lines.push(l))).not.toThrow();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^⚠️ {2}Variable inconnue/);
  });
});

describe('validateEnv — chiffrement de la liaison avec la base (S5-24 partie 2)', () => {
  it('valeur inconnue refusée', () => {
    expect(validateEnv({ ...VALID_PROD_ENV, DATABASE_SSL: 'oui' }).join('\n')).toMatch(/DATABASE_SSL doit valoir require ou verify/);
  });

  it('« verify » sans certificat d\'autorité : refusé', () => {
    expect(validateEnv({ ...VALID_PROD_ENV, DATABASE_SSL: 'verify' }).join('\n')).toMatch(/DATABASE_SSL_CA/);
  });

  it('production sans DATABASE_SSL : démarre, mais l\'avertissement est écrit', () => {
    const { DATABASE_SSL, ...sansSsl } = VALID_PROD_ENV;
    expect(DATABASE_SSL).toBe('require');
    expect(validateEnv(sansSsl)).toEqual([]);
    expect(envWarnings(sansSsl).join('\n')).toMatch(/NON chiffrée/);
  });
});
