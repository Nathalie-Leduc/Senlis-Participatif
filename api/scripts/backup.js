// ══════════════════════════════════════════════════════════
// Sauvegardes — S5-23
//
// Usage :
//   npm run backup                          → sauvegarde maintenant
//                                             (chaque nuit : clevercloud/backup.sh)
//   npm run backup -- --list                → liste les sauvegardes du stockage
//   npm run backup -- --download <clé>      → télécharge ET déchiffre une
//                                             sauvegarde dans le dossier courant
//   npm run backup -- --decrypt <fichier>   → déchiffre un .enc déjà téléchargé
//                                             (depuis la console Cellar, par ex.)
//
// Les deux dernières servent à RESTAURER : procédure complète dans le
// document 34 (§ 6 bis) et dans api/README-api.md.
//
// Toute la logique vit dans src/services/backup.js et
// src/lib/backupCrypto.js, testés par tests/backup.test.js.
// ══════════════════════════════════════════════════════════

import { writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { backupConfig, createS3Storage, runBackup, formatSize } from '../src/services/backup.js';
import { decryptFile } from '../src/lib/backupCrypto.js';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

// « postgres/senlis-…dump.enc » → « senlis-…dump » dans le dossier courant
const plainName = (file) => path.basename(file).replace(/\.enc$/, '');

try {
  if (args.includes('--decrypt')) {
    // Pas besoin du stockage : seulement de la phrase secrète
    const file = option('--decrypt');
    if (!file) throw new Error('Indiquez le fichier : npm run backup -- --decrypt <fichier.enc>');
    const passphrase = process.env.BACKUP_PASSPHRASE;
    if (!passphrase) throw new Error('BACKUP_PASSPHRASE manquante (à mettre dans api/.env le temps de la restauration)');
    const out = plainName(file);
    await decryptFile(file, out, passphrase);
    console.log(`🔓 Déchiffré : ${out}`);
  } else if (args.includes('--list') || args.includes('--download')) {
    const { errors, config } = backupConfig();
    if (errors.length > 0) throw new Error(errors.join('\n'));
    const storage = await createS3Storage(config);

    if (args.includes('--list')) {
      const objects = (await storage.list()).sort((a, b) => b.lastModified - a.lastModified);
      console.log(`📦 ${objects.length} sauvegarde(s) dans « ${config.bucket} » (la plus récente d'abord) :`);
      for (const o of objects) {
        console.log(`   ${o.key}   ${formatSize(o.size)}`);
      }
    } else {
      const key = option('--download');
      if (!key) throw new Error('Indiquez la clé : npm run backup -- --download postgres/senlis-….sql.gz.enc');
      const encrypted = path.basename(key);
      await writeFile(encrypted, await storage.get(key));
      const out = plainName(key);
      try {
        await decryptFile(encrypted, out, config.passphrase);
      } finally {
        await rm(encrypted, { force: true }); // on ne garde que la version utile
      }
      console.log(`📥 Téléchargé et déchiffré : ${out}`);
    }
  } else {
    const started = Date.now();
    console.log(`💾 Sauvegarde — ${new Date().toISOString()}`);
    const report = await runBackup({ log: (line) => console.log(`   ${line}`) });
    console.log(`✅ Terminée en ${((Date.now() - started) / 1000).toFixed(1)} s (${report.deleted.length} ancienne(s) effacée(s))`);
  }
} catch (err) {
  // Code de sortie 1 : la tâche planifiée apparaît en erreur dans les
  // journaux de Clever Cloud (même principe que la purge).
  console.error('❌ Sauvegarde :', err.message);
  process.exitCode = 1;
}
