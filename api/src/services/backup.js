// ══════════════════════════════════════════════════════════
// Sauvegarde quotidienne — S5-23
//
// Chaque nuit (clevercloud/backup.sh, 2 h 47 UTC, AVANT la purge) :
//   1. pg_dump copie la base dans un fichier SQL compressé (.sql.gz),
//      qui se restaure avec psql ;
//   2. tar regroupe les images des propositions (le FS Bucket de
//      Clever Cloud ne garde ses propres copies que 72 h) ;
//   3. chaque fichier est CHIFFRÉ (lib/backupCrypto.js) ;
//   4. puis envoyé vers un stockage S3 SÉPARÉ (Cellar chez Clever
//      Cloud, ou tout autre service compatible S3) ;
//   5. enfin, les sauvegardes de plus de 30 jours sont effacées —
//      mais jamais les 7 plus récentes (voir selectExpired).
//
// Analogie : Clever Cloud fait déjà une photocopie de la base chaque
// jour, rangée dans le même bâtiment pendant 7 jours. Ici, on emporte
// en plus une copie sous scellés dans un autre coffre, gardée un mois.
// Si le bâtiment brûle (compte supprimé, base effacée par erreur et
// remarquée trop tard), le coffre est toujours là.
//
// Tout est injectable (stockage, date, journal) : les tests utilisent
// un faux stockage en mémoire, et le vrai pg_dump sur la base de test.
// ══════════════════════════════════════════════════════════

import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { URL } from 'node:url';
import { mkdtemp, readFile, rm, stat, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { databaseUrl } from '../lib/databaseUrl.js';
import { encryptFile } from '../lib/backupCrypto.js';
import { sslOptions } from '../lib/poolOptions.js';

export const DEFAULT_RETENTION_DAYS = 30;
// Garde-fou : si les sauvegardes s'arrêtaient pendant plus d'un mois
// (panne non remarquée), la règle « plus de 30 jours » effacerait
// TOUT. On garde donc toujours les 7 dernières, quel que soit leur âge.
export const KEEP_AT_LEAST = 7;
export const MIN_PASSPHRASE_LENGTH = 32;

// Les deux familles de sauvegardes, chacune dans son « dossier »
export const KINDS = {
  database: { prefix: 'postgres/', extension: 'sql.gz' },
  uploads: { prefix: 'uploads/', extension: 'tar.gz' },
};

/**
 * Lit et vérifie la configuration. Fonction PURE (comme validateEnv) :
 * elle reçoit l'environnement en paramètre, pour des tests simples.
 *
 * Chez Clever Cloud, un Cellar RELIÉ à l'application fournit tout seul
 * CELLAR_ADDON_HOST, CELLAR_ADDON_KEY_ID et CELLAR_ADDON_KEY_SECRET :
 * on les lit à défaut des variables BACKUP_S3_* (même principe que
 * POSTGRESQL_ADDON_URI pour la base).
 *
 * @returns {{ errors: string[], config: object }}
 */
export function backupConfig(env = process.env) {
  const errors = [];
  const endpoint = env.BACKUP_S3_ENDPOINT || cellarEndpoint(env.CELLAR_ADDON_HOST);
  const config = {
    databaseUrl: databaseUrl(env),
    endpoint,
    region: env.BACKUP_S3_REGION || 'us-east-1', // Cellar ignore la région, le SDK en exige une
    bucket: env.BACKUP_S3_BUCKET,
    accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID || env.CELLAR_ADDON_KEY_ID,
    secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY || env.CELLAR_ADDON_KEY_SECRET,
    passphrase: env.BACKUP_PASSPHRASE,
    retentionDays: env.BACKUP_RETENTION_DAYS ? Number(env.BACKUP_RETENTION_DAYS) : DEFAULT_RETENTION_DAYS,
    pgDump: env.BACKUP_PG_DUMP || 'pg_dump',
  };

  if (!config.databaseUrl) errors.push('Sauvegarde : DATABASE_URL (ou POSTGRESQL_ADDON_URI) manquant');
  if (!config.endpoint) errors.push('Sauvegarde : BACKUP_S3_ENDPOINT manquant (ou Cellar non relié à l\'application)');
  if (!config.bucket) errors.push('Sauvegarde : BACKUP_S3_BUCKET manquant (nom du bucket)');
  if (!config.accessKeyId || !config.secretAccessKey) {
    errors.push('Sauvegarde : clés d\'accès S3 manquantes (BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY, ou Cellar relié)');
  }
  if (!config.passphrase || config.passphrase.length < MIN_PASSPHRASE_LENGTH) {
    errors.push(`Sauvegarde : BACKUP_PASSPHRASE manquante ou trop courte (${MIN_PASSPHRASE_LENGTH} caractères au moins — npm run secrets en génère une)`);
  }
  if (!Number.isInteger(config.retentionDays) || config.retentionDays < 7 || config.retentionDays > 365) {
    errors.push('Sauvegarde : BACKUP_RETENTION_DAYS doit être un nombre entier de jours, entre 7 et 365');
  }

  return { errors, config };
}

// CELLAR_ADDON_HOST vaut « cellar-c2.services.clever-cloud.com »…
// ou parfois déjà « https://… » selon les pages de la documentation :
// on accepte les deux.
function cellarEndpoint(host) {
  if (!host) return undefined;
  return /^https?:\/\//.test(host) ? host : `https://${host}`;
}

/**
 * Nom du fichier dans le stockage, daté en UTC et triable :
 *   postgres/senlis-2026-12-02T02-47-00Z.sql.gz.enc
 * (pas de « : » dans l'heure : certains outils les refusent dans un nom)
 */
export function backupKey(kind, date) {
  const { prefix, extension } = KINDS[kind];
  const stamp = date.toISOString().slice(0, 19).replaceAll(':', '-');
  return `${prefix}senlis-${stamp}Z.${extension}.enc`;
}

/**
 * Choisit les sauvegardes à effacer, dossier par dossier : plus
 * anciennes que `retentionDays`, SAUF les `keepAtLeast` plus récentes.
 *
 * @param {{ key: string, lastModified: Date }[]} objects
 * @returns {string[]} les clés à effacer
 */
export function selectExpired(objects, { now, retentionDays, keepAtLeast = KEEP_AT_LEAST }) {
  const limit = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  const expired = [];

  for (const { prefix } of Object.values(KINDS)) {
    const newestFirst = objects
      .filter((o) => o.key.startsWith(prefix))
      .sort((a, b) => b.lastModified - a.lastModified);

    for (const object of newestFirst.slice(keepAtLeast)) {
      if (object.lastModified.getTime() < limit) expired.push(object.key);
    }
  }
  return expired;
}

/**
 * Lance une commande et attend sa fin. stderr est gardé pour expliquer
 * un échec dans les journaux.
 */
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (err) => {
      reject(new Error(err.code === 'ENOENT' ? `${command} introuvable sur cette machine` : err.message));
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} a échoué (code ${code}) : ${stderr.trim()}`));
    });
  });
}

/**
 * Tables de CONFIGURATION des extensions (ex. public.spatial_ref_sys de
 * PostGIS, que Clever Cloud installe dans « public »).
 *
 * Essai de restauration du 01/12 : même avec --schema=public, pg_dump
 * copie leurs données, car l'extension les déclare « à sauvegarder »
 * (pg_extension_config_dump). Mais l'extension elle-même n'est pas
 * copiée : à la restauration, la table n'existe pas →
 * « la relation public.spatial_ref_sys n'existe pas ».
 *
 * Plutôt que de viser seulement PostGIS, on demande à la base la liste
 * de TOUTES ces tables (le catalogue pg_extension reste lisible sur le
 * plan DEV), et on les exclut. L'application n'en utilise aucune.
 *
 * @returns {Promise<string[]>} noms qualifiés et protégés, ex. "public"."spatial_ref_sys"
 */
export async function extensionConfigTables(url) {
  const { default: pg } = await import('pg');
  // Même connexion que l'API (lib/prisma.js), chiffrée de la même façon
  const client = new pg.Client({ connectionString: url, ssl: sslOptions() });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(`connexion à la base impossible : ${err.message}`, { cause: err });
  }
  try {
    const { rows } = await client.query(`
      SELECT format('%I.%I', n.nspname, c.relname) AS name
      FROM pg_extension e
      CROSS JOIN LATERAL unnest(e.extconfig) AS t(oid)
      JOIN pg_class c ON c.oid = t.oid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      ORDER BY 1`);
    return rows.map((r) => r.name);
  } finally {
    await client.end();
  }
}

/**
 * Copie la base avec pg_dump.
 *
 * L'adresse est découpée plutôt que passée telle quelle :
 * - le mot de passe part dans PGPASSWORD, jamais dans la ligne de
 *   commande (visible par `ps` sur la machine) ;
 * - Prisma accepte des options que pg_dump refuse (« ?schema=public ») :
 *   on ne garde que sslmode.
 *
 * Format SQL texte, et non « custom » (recette du 01/12) : la base de
 * production est sur le plan DEV de Clever Cloud, où la table système
 * pg_database est interdite en lecture. Le format « custom » la lit
 * TOUJOURS (pour décrire la base elle-même) et échouait :
 *   « permission denied for table pg_database ».
 * Le format texte ne la lit que si on demande --create (on ne le fait
 * pas), et --no-subscriptions évite l'autre requête qui la touche.
 *
 * --schema=public (essai de restauration du 01/12) : la base DEV contient
 * aussi une quarantaine d'EXTENSIONS préinstallées par Clever Cloud
 * (autoinc, pg_trgm…) et un second schéma. Copiées, elles rendaient la
 * restauration impossible sans super-utilisateur (« droit refusé pour
 * créer l'extension autoinc »). L'application n'en utilise aucune :
 * tout ce que Prisma crée (tables, types, migrations) vit dans « public ».
 *
 * Analogie : on demandait un déménagement « avec le plan de l'immeuble »,
 * alors que le gardien refuse de montrer le plan. On déménage donc
 * seulement le contenu de l'appartement — c'est tout ce qu'il nous faut.
 */
export async function dumpDatabase(url, destination, pgDump = 'pg_dump') {
  const excluded = await extensionConfigTables(url);
  const u = new URL(url);
  const env = { ...process.env, PGPASSWORD: decodeURIComponent(u.password) };
  const sslmode = u.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  // S5-24 : même exigence que l'API. Par défaut, pg_dump chiffre « si
  // possible » (prefer) ; avec DATABASE_SSL, il refuse de copier la
  // base en clair.
  else if (process.env.DATABASE_SSL) env.PGSSLMODE = 'require';

  await run(pgDump, pgDumpArgs(u, destination, excluded), { env });
}

/**
 * Options de pg_dump (fonction pure, testée sans base de données).
 * @param {URL} u adresse de la base, déjà découpée
 * @param {string[]} excluded tables d'extension à laisser de côté
 */
export function pgDumpArgs(u, destination, excluded = []) {
  return [
    '--format=plain', // SQL lisible, restauré avec psql (voir plus haut)
    '--compress=6', // gzip : quelques Mo deviennent quelques centaines de ko
    '--no-subscriptions', // évite une requête sur pg_database (plan DEV)
    '--schema=public', // nos données seulement, sans les extensions de l'hébergeur
    // … ni les tables de configuration de ces extensions (voir plus haut).
    // Les guillemets de format('%I.%I') évitent qu'un « _ » ou une
    // majuscule soient pris pour un motif.
    ...excluded.map((table) => `--exclude-table=${table}`),
    '--clean', // le fichier commence par effacer les tables…
    '--if-exists', // … sans erreur si elles n'existent pas (base neuve)
    '--no-owner', // l'utilisateur de la base change d'une installation à l'autre
    '--no-privileges',
    `--host=${u.hostname}`,
    `--port=${u.port || 5432}`,
    `--username=${decodeURIComponent(u.username)}`,
    `--dbname=${decodeURIComponent(u.pathname.slice(1))}`,
    `--file=${destination}`,
  ];
}

/**
 * Archive le dossier des images (uploads/). Retourne false s'il
 * n'existe pas encore (aucune image envoyée) : rien à sauvegarder.
 */
export async function archiveUploads(uploadsDir, destination) {
  try {
    await access(uploadsDir);
  } catch {
    return false;
  }
  // -C : se placer dans le dossier parent, pour que l'archive contienne
  // « uploads/proposals/… » et se restaure au bon endroit.
  await run('tar', ['-czf', destination, '-C', path.dirname(uploadsDir), path.basename(uploadsDir)]);
  return true;
}

/**
 * Le vrai stockage S3 (Cellar ou autre). Le SDK AWS est chargé à la
 * demande : l'API, qui ne s'en sert jamais, ne paie pas son import.
 */
export async function createS3Storage(config) {
  const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    forcePathStyle: true, // https://hôte/bucket/clé : accepté par tous les services compatibles S3
    // Depuis 2025, le SDK ajoute par défaut des sommes de contrôle
    // (CRC32) que des services compatibles S3 refusent encore :
    // seulement quand l'opération l'exige.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const Bucket = config.bucket;

  return {
    // Le fichier est lu en entier : la base de Senlis pèse quelques Mo.
    async put(key, filePath) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: await readFile(filePath) }));
    },
    // Une liste S3 renvoie 1 000 objets au plus : on suit les pages.
    async list() {
      const objects = [];
      let ContinuationToken;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket, ContinuationToken }));
        for (const o of page.Contents ?? []) {
          objects.push({ key: o.Key, lastModified: o.LastModified, size: o.Size });
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken);
      return objects;
    },
    // Une par une (DeleteObjects groupé exige une somme de contrôle que
    // tous les services ne calculent pas) : une ou deux par nuit.
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    async get(key) {
      const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      return Buffer.from(await res.Body.transformToByteArray());
    },
  };
}

/**
 * Sauvegarde complète. Les fichiers en clair ne vivent que dans un
 * dossier temporaire, effacé à la fin — même en cas d'échec.
 *
 * @returns {Promise<{ database: object, uploads: object|null, deleted: string[] }>}
 */
export async function runBackup({
  env = process.env,
  storage,
  now = new Date(),
  uploadsDir = path.join(process.cwd(), 'uploads'),
  log = () => {},
}) {
  const { errors, config } = backupConfig(env);
  if (errors.length > 0) throw new Error(`Configuration invalide :\n- ${errors.join('\n- ')}`);

  const store = storage ?? await createS3Storage(config);
  const work = await mkdtemp(path.join(tmpdir(), 'senlis-backup-'));
  const report = { database: null, uploads: null, deleted: [] };

  try {
    // 1-4. La base
    const dump = path.join(work, 'base.sql.gz');
    await dumpDatabase(config.databaseUrl, dump, config.pgDump);
    report.database = await encryptAndSend(store, 'database', dump, config.passphrase, now);
    log(`Base : ${report.database.key} (${formatSize(report.database.size)})`);

    // 1-4 bis. Les images
    const archive = path.join(work, 'uploads.tar.gz');
    if (await archiveUploads(uploadsDir, archive)) {
      report.uploads = await encryptAndSend(store, 'uploads', archive, config.passphrase, now);
      log(`Images : ${report.uploads.key} (${formatSize(report.uploads.size)})`);
    } else {
      log('Images : aucun dossier uploads/, rien à sauvegarder');
    }

    // 5. Ménage — seulement APRÈS un envoi réussi : si l'envoi du
    // jour a échoué, on n'efface surtout pas les anciennes copies.
    const expired = selectExpired(await store.list(), { now, retentionDays: config.retentionDays });
    for (const key of expired) {
      await store.remove(key);
      report.deleted.push(key);
    }
    log(`Anciennes sauvegardes effacées : ${report.deleted.length}`);

    return report;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function encryptAndSend(store, kind, file, passphrase, now) {
  const encrypted = `${file}.enc`;
  await encryptFile(file, encrypted, passphrase);
  const key = backupKey(kind, now);
  await store.put(key, encrypted);
  return { key, size: (await stat(encrypted)).size };
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} ko`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}
