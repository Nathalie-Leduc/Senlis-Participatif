// ══════════════════════════════════════════════════════════
// Tests — sauvegarde quotidienne (S5-23)
//
// Le stockage S3 est remplacé par un faux, en mémoire. Tout le reste
// est VRAI : pg_dump sur la base de test, tar, chiffrement — puis on
// déchiffre et on relit le fichier SQL obtenu. Une
// sauvegarde qu'on n'a jamais réussi à relire n'est pas une sauvegarde.
// ══════════════════════════════════════════════════════════

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { URL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { encryptFile, decryptFile } from '../src/lib/backupCrypto.js';
import {
  backupConfig, backupKey, selectExpired, runBackup, formatSize, KEEP_AT_LEAST,
  pgDumpArgs, extensionConfigTables,
} from '../src/services/backup.js';
import { seedProposal } from './helpers.js';

const PASSPHRASE = 'une-phrase-secrete-de-test-assez-longue-pour-passer';
const DAY = 24 * 60 * 60 * 1000;

// pg_dump est fourni par PostgreSQL (développement,
// CI GitHub, Clever Cloud). Absents : les tests de bout en bout sont
// sautés plutôt que de faire échouer toute la suite.
function hasTool(tool) {
  try {
    execFileSync(tool, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const HAS_PG_TOOLS = hasTool('pg_dump');

let work;
beforeAll(async () => { work = await mkdtemp(path.join(tmpdir(), 'senlis-test-backup-')); });
afterAll(async () => { await rm(work, { recursive: true, force: true }); });

// Faux stockage S3 : un simple dictionnaire clé → contenu
function memoryStorage(initial = []) {
  const objects = new Map(initial.map((o) => [o.key, o]));
  return {
    objects,
    async put(key, filePath) {
      objects.set(key, { key, body: await readFile(filePath), lastModified: new Date() });
    },
    async list() {
      return [...objects.values()].map(({ key, lastModified, body }) => ({ key, lastModified, size: body?.length ?? 0 }));
    },
    async remove(key) { objects.delete(key); },
  };
}

const ENV = {
  DATABASE_URL: process.env.DATABASE_URL,
  BACKUP_S3_ENDPOINT: 'https://stockage.example',
  BACKUP_S3_BUCKET: 'senlis-test',
  BACKUP_S3_ACCESS_KEY_ID: 'cle',
  BACKUP_S3_SECRET_ACCESS_KEY: 'secret',
  BACKUP_PASSPHRASE: PASSPHRASE,
};

// ── Chiffrement ───────────────────────────────────────────
describe('Chiffrement des sauvegardes (AES-256-GCM)', () => {
  it('chiffre puis déchiffre à l\'identique, sans laisser le texte en clair', async () => {
    const plain = path.join(work, 'clair.txt');
    const contenu = 'Dupont Marie, 12 rue de la République, Senlis\n'.repeat(500);
    await writeFile(plain, contenu);

    await encryptFile(plain, `${plain}.enc`, PASSPHRASE);
    const chiffre = await readFile(`${plain}.enc`);
    expect(chiffre.subarray(0, 9).toString()).toBe('SENLISBK1');
    expect(chiffre.includes(Buffer.from('Dupont'))).toBe(false);

    await decryptFile(`${plain}.enc`, path.join(work, 'relu.txt'), PASSPHRASE);
    expect(await readFile(path.join(work, 'relu.txt'), 'utf8')).toBe(contenu);
  });

  it('deux chiffrements du même fichier diffèrent (sel et IV tirés au hasard)', async () => {
    const plain = path.join(work, 'meme.txt');
    await writeFile(plain, 'même contenu');
    await encryptFile(plain, path.join(work, 'a.enc'), PASSPHRASE);
    await encryptFile(plain, path.join(work, 'b.enc'), PASSPHRASE);
    expect((await readFile(path.join(work, 'a.enc'))).equals(await readFile(path.join(work, 'b.enc')))).toBe(false);
  });

  it('mauvaise phrase secrète : refus, et aucun fichier de sortie laissé', async () => {
    const plain = path.join(work, 'secret.txt');
    await writeFile(plain, 'données personnelles');
    await encryptFile(plain, `${plain}.enc`, PASSPHRASE);
    const out = path.join(work, 'jamais.txt');

    await expect(decryptFile(`${plain}.enc`, out, 'une-autre-phrase-secrete-tout-aussi-longue'))
      .rejects.toMatchObject({ code: 'BACKUP_DECRYPT' });
    await expect(readFile(out)).rejects.toThrow(); // effacé
  });

  it('fichier modifié d\'un seul octet : refusé (pas de restauration corrompue)', async () => {
    const plain = path.join(work, 'intact.txt');
    await writeFile(plain, 'x'.repeat(1000));
    await encryptFile(plain, `${plain}.enc`, PASSPHRASE);
    const bytes = await readFile(`${plain}.enc`);
    bytes[100] ^= 1; // un bit changé au milieu
    await writeFile(`${plain}.enc`, bytes);

    await expect(decryptFile(`${plain}.enc`, path.join(work, 'abime.txt'), PASSPHRASE))
      .rejects.toMatchObject({ code: 'BACKUP_DECRYPT' });
  });

  it('un fichier qui n\'est pas une sauvegarde : BACKUP_FORMAT', async () => {
    const autre = path.join(work, 'autre.enc');
    await writeFile(autre, 'ceci est un fichier texte ordinaire, pas une sauvegarde');
    await expect(decryptFile(autre, path.join(work, 'x'), PASSPHRASE))
      .rejects.toMatchObject({ code: 'BACKUP_FORMAT' });
  });
});

// ── Configuration ─────────────────────────────────────────
describe('backupConfig', () => {
  it('configuration complète : aucune erreur, 30 jours par défaut', () => {
    const { errors, config } = backupConfig(ENV);
    expect(errors).toEqual([]);
    expect(config.retentionDays).toBe(30);
    expect(config.pgDump).toBe('pg_dump');
  });

  it('Cellar relié : hôte et clés lus dans les variables CELLAR_ADDON_*', () => {
    const { errors, config } = backupConfig({
      DATABASE_URL: 'postgresql://u:p@h/db',
      CELLAR_ADDON_HOST: 'cellar-c2.services.clever-cloud.com',
      CELLAR_ADDON_KEY_ID: 'id-cellar',
      CELLAR_ADDON_KEY_SECRET: 'secret-cellar',
      BACKUP_S3_BUCKET: 'senlis-sauvegardes',
      BACKUP_PASSPHRASE: PASSPHRASE,
    });
    expect(errors).toEqual([]);
    expect(config.endpoint).toBe('https://cellar-c2.services.clever-cloud.com');
    expect(config.accessKeyId).toBe('id-cellar');

    // Hôte déjà fourni avec « https:// » : pas de doublon
    const avecSchema = backupConfig({ CELLAR_ADDON_HOST: 'https://cellar-c2.services.clever-cloud.com' }).config;
    expect(avecSchema.endpoint).toBe('https://cellar-c2.services.clever-cloud.com');
  });

  it('phrase secrète trop courte, bucket absent, rétention hors bornes : tout est signalé', () => {
    const { errors } = backupConfig({ ...ENV, BACKUP_PASSPHRASE: 'courte', BACKUP_S3_BUCKET: '', BACKUP_RETENTION_DAYS: '3' });
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toMatch(/BACKUP_PASSPHRASE/);
    expect(errors.join('\n')).toMatch(/BACKUP_S3_BUCKET/);
    expect(errors.join('\n')).toMatch(/BACKUP_RETENTION_DAYS/);
  });
});

// ── Noms et rétention ─────────────────────────────────────
describe('Noms des fichiers et rétention', () => {
  it('nom daté en UTC, triable, sans « : »', () => {
    const date = new Date('2026-12-02T02:47:05Z');
    expect(backupKey('database', date)).toBe('postgres/senlis-2026-12-02T02-47-05Z.sql.gz.enc');
    expect(backupKey('uploads', date)).toBe('uploads/senlis-2026-12-02T02-47-05Z.tar.gz.enc');
  });

  // Une sauvegarde par jour pendant `days` jours, la plus récente aujourd'hui
  const daily = (prefix, days, now) => Array.from({ length: days }, (_, i) => ({
    key: `${prefix}senlis-jour-${i}`, lastModified: new Date(now - i * DAY),
  }));

  it('efface au-delà de 30 jours, dossier par dossier', () => {
    const now = new Date('2026-12-31T03:00:00Z');
    const objects = [...daily('postgres/', 35, now), ...daily('uploads/', 35, now)];
    const expired = selectExpired(objects, { now, retentionDays: 30 });

    // Jours 31 à 34 de chaque dossier (le jour 30 est pile à la limite : gardé)
    expect(expired).toHaveLength(8);
    expect(expired).toContain('postgres/senlis-jour-34');
    expect(expired).toContain('uploads/senlis-jour-31');
    expect(expired).not.toContain('postgres/senlis-jour-30');
  });

  it(`sauvegardes arrêtées depuis 2 mois : les ${KEEP_AT_LEAST} dernières sont gardées malgré leur âge`, () => {
    const now = new Date('2026-12-31T03:00:00Z');
    const old = daily('postgres/', 10, now - 60 * DAY); // de 60 à 69 jours
    const expired = selectExpired(old, { now, retentionDays: 30 });
    expect(expired).toHaveLength(10 - KEEP_AT_LEAST);
  });

  it('ne touche pas aux fichiers rangés ailleurs dans le bucket', () => {
    const now = new Date('2026-12-31T03:00:00Z');
    const autres = Array.from({ length: 20 }, (_, i) => ({ key: `notes/vieux-${i}`, lastModified: new Date(now - 400 * DAY) }));
    expect(selectExpired(autres, { now, retentionDays: 30 })).toEqual([]);
  });

  it('formatSize écrit les tailles à la française', () => {
    expect(formatSize(512)).toBe('512 o');
    expect(formatSize(1536)).toBe('1,5 ko');
    expect(formatSize(3 * 1024 * 1024)).toBe('3,0 Mo');
  });
});

// ── De bout en bout ───────────────────────────────────────
describe('extensionConfigTables', () => {
  it('base de test sans extension à configuration : liste vide', async () => {
    expect(await extensionConfigTables(process.env.DATABASE_URL)).toEqual([]);
  });
});

describe.skipIf(!HAS_PG_TOOLS)('runBackup — de bout en bout (vrai pg_dump)', () => {
  it('base et images envoyées chiffrées, relisibles, anciennes copies effacées', async () => {
    // Une donnée reconnaissable dans la base…
    await seedProposal({ title: 'Proposition témoin de la sauvegarde' });
    // … et une image dans un dossier uploads/ de test
    const uploadsDir = path.join(work, 'uploads');
    await mkdir(path.join(uploadsDir, 'proposals'), { recursive: true });
    await writeFile(path.join(uploadsDir, 'proposals', 'photo.webp'), 'image de test');

    const now = new Date('2026-12-02T02:47:00Z');
    // Une vieille sauvegarde qui doit partir, et des récentes qui restent
    const storage = memoryStorage([
      { key: 'postgres/senlis-tres-vieille', lastModified: new Date(now - 90 * DAY), body: Buffer.from('') },
      ...Array.from({ length: KEEP_AT_LEAST }, (_, i) => ({
        key: `postgres/senlis-recente-${i}`, lastModified: new Date(now - (i + 1) * DAY), body: Buffer.from(''),
      })),
    ]);
    const lines = [];

    const report = await runBackup({ env: ENV, storage, now, uploadsDir, log: (l) => lines.push(l) });

    expect(report.database.key).toBe('postgres/senlis-2026-12-02T02-47-00Z.sql.gz.enc');
    expect(report.uploads.key).toBe('uploads/senlis-2026-12-02T02-47-00Z.tar.gz.enc');
    expect(report.deleted).toEqual(['postgres/senlis-tres-vieille']);
    expect(lines.some((l) => l.startsWith('Base : postgres/'))).toBe(true);

    // Rien en clair dans le stockage
    const dbBody = storage.objects.get(report.database.key).body;
    expect(dbBody.subarray(0, 9).toString()).toBe('SENLISBK1');
    expect(dbBody.includes(Buffer.from('Proposition témoin'))).toBe(false);

    // Déchiffrer, décompresser, et lire le SQL : il recrée les tables
    // (en commençant par les effacer) et contient les données
    await writeFile(path.join(work, 'db.enc'), dbBody);
    await decryptFile(path.join(work, 'db.enc'), path.join(work, 'db.sql.gz'), PASSPHRASE);
    const sql = gunzipSync(await readFile(path.join(work, 'db.sql.gz'))).toString('utf8');
    expect(sql).toContain('DROP TABLE IF EXISTS public."Proposal"');
    expect(sql).toContain('CREATE TABLE public."Proposal"');
    expect(sql).toMatch(/COPY public\."Proposal" .* FROM stdin;/);
    expect(sql).toContain('Proposition témoin de la sauvegarde');
    // Ni propriétaire ni droits : restaurable avec n'importe quel compte
    expect(sql).not.toMatch(/OWNER TO/);
    // Pas de CREATE DATABASE : c'est ce qui lirait pg_database (plan DEV)
    expect(sql).not.toMatch(/CREATE DATABASE/);
    // Pas d'extension : en recréer une exige un super-utilisateur
    expect(sql).not.toMatch(/CREATE EXTENSION/);

    // Les images : une vraie archive tar.gz qui contient la photo
    await writeFile(path.join(work, 'up.enc'), storage.objects.get(report.uploads.key).body);
    await decryptFile(path.join(work, 'up.enc'), path.join(work, 'up.tar.gz'), PASSPHRASE);
    const files = execFileSync('tar', ['-tzf', path.join(work, 'up.tar.gz')], { encoding: 'utf8' });
    expect(files).toContain('uploads/proposals/photo.webp');
  });

  it('pas encore de dossier uploads/ : seule la base est sauvegardée', async () => {
    const storage = memoryStorage();
    const report = await runBackup({ env: ENV, storage, uploadsDir: path.join(work, 'inexistant') });
    expect(report.uploads).toBeNull();
    expect(storage.objects.size).toBe(1);
  });

  it('base injoignable : erreur claire, et AUCUNE ancienne copie effacée', async () => {
    const old = { key: 'postgres/senlis-tres-vieille', lastModified: new Date(Date.now() - 90 * DAY), body: Buffer.from('') };
    const storage = memoryStorage([old]);
    const env = { ...ENV, DATABASE_URL: 'postgresql://personne:faux@localhost:5432/base_inexistante' };

    await expect(runBackup({ env, storage })).rejects.toThrow(/connexion à la base impossible/);
    expect(storage.objects.has(old.key)).toBe(true);
  });
});

// ── Options de pg_dump (plan DEV de Clever Cloud) ─────────
describe('pgDumpArgs — options compatibles avec le plan DEV', () => {
  const u = new URL('postgresql://senlis:secret@pg.example:5432/senlis_prod?schema=public&sslmode=require');
  const args = pgDumpArgs(u, '/tmp/base.sql.gz', ['"public"."spatial_ref_sys"']);

  it('SQL compressé, schéma public seulement, sans abonnements (pg_database interdite)', () => {
    expect(args).toEqual(expect.arrayContaining([
      '--format=plain', '--no-subscriptions', '--schema=public', '--clean', '--if-exists', '--no-owner', '--no-privileges',
    ]));
    expect(args).not.toContain('--format=custom');
    expect(args).not.toContain('--create');
  });

  it('exclut les tables de configuration des extensions (PostGIS : spatial_ref_sys)', () => {
    expect(args).toContain('--exclude-table="public"."spatial_ref_sys"');
  });

  it('jamais le mot de passe ni les options de Prisma dans la ligne de commande', () => {
    expect(args.join(' ')).not.toContain('secret');
    expect(args.join(' ')).not.toContain('schema=public&');
    expect(args).toContain('--dbname=senlis_prod');
  });
});

describe('runBackup — configuration', () => {
  it('configuration incomplète : rien n\'est lancé', async () => {
    await expect(runBackup({ env: { DATABASE_URL: 'x' }, storage: memoryStorage() }))
      .rejects.toThrow(/Configuration invalide/);
  });

  it('pg_dump introuvable : message explicite', async () => {
    await expect(runBackup({ env: { ...ENV, BACKUP_PG_DUMP: 'pg_dump_qui_n_existe_pas' }, storage: memoryStorage() }))
      .rejects.toThrow(/introuvable/);
  });
});

