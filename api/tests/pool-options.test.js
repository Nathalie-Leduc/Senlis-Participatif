// Tests — réserve de connexions PostgreSQL (recette du 02/12, plan DEV à 5 connexions)
import { describe, it, expect } from 'vitest';
import pg from 'pg';
import { poolOptions, parsePoolMax, sslOptions, DEFAULT_POOL_MAX } from '../src/lib/poolOptions.js';
import { validateEnv } from '../src/lib/validateEnv.js';

describe('poolOptions', () => {
  it('plan DEV : DATABASE_POOL_MAX=2 → 2 connexions au plus, les autres requêtes attendent', () => {
    expect(poolOptions({ DATABASE_POOL_MAX: '2' }, 'postgresql://x').max).toBe(2);
  });

  it('sans réglage : 10, comme avant (développement, plan dédié)', () => {
    expect(poolOptions({}).max).toBe(DEFAULT_POOL_MAX);
  });

  it('connexions inutilisées rendues, attente bornée', () => {
    expect(poolOptions({})).toMatchObject({ idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
  });

  it('valeur invalide refusée au démarrage', () => {
    expect(parsePoolMax('deux')).toBeNull();
    expect(parsePoolMax('0')).toBeNull();
    expect(validateEnv({ DATABASE_URL: 'x', JWT_SECRET: 'y', DATABASE_POOL_MAX: '2,5' }).join('\n')).toMatch(/DATABASE_POOL_MAX/);
  });
});

describe('sslOptions — liaison API ↔ base chiffrée (S5-24 partie 2)', () => {
  it('sans réglage : pas de chiffrement (base locale de développement)', () => {
    expect(sslOptions({})).toBeUndefined();
    expect(poolOptions({}).ssl).toBeUndefined();
  });

  it('« require » : chiffré, certificat non vérifié (celui de Clever Cloud n\'est pas public)', () => {
    expect(sslOptions({ DATABASE_SSL: 'require' })).toEqual({ rejectUnauthorized: false });
  });

  it('« verify » : certificat vérifié avec l\'autorité fournie (« \\n » remis en retours à la ligne)', () => {
    const ssl = sslOptions({ DATABASE_SSL: 'verify', DATABASE_SSL_CA: '-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----' });
    expect(ssl).toEqual({ rejectUnauthorized: true, ca: '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----' });
  });

  // De bout en bout, si le PostgreSQL de la machine accepte TLS (le
  // développement sous Ubuntu, oui ; le conteneur de la CI, non → sauté)
  it('« require » : la connexion obtenue est VRAIMENT chiffrée (pg_stat_ssl)', async (ctx) => {
    const probe = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await probe.connect();
    const { rows: [{ ssl }] } = await probe.query('SHOW ssl');
    await probe.end();
    if (ssl !== 'on') ctx.skip();

    const client = new pg.Client(poolOptions({ DATABASE_SSL: 'require' }, process.env.DATABASE_URL));
    await client.connect();
    const { rows: [row] } = await client.query('SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()');
    await client.end();
    expect(row.ssl).toBe(true);
    expect(row.version).toMatch(/^TLSv1\.[23]$/);
  });
});
