// Tests — réserve de connexions PostgreSQL (recette du 02/12, plan DEV à 5 connexions)
import { describe, it, expect } from 'vitest';
import { poolOptions, parsePoolMax, DEFAULT_POOL_MAX } from '../src/lib/poolOptions.js';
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
