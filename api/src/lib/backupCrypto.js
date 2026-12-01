// ══════════════════════════════════════════════════════════
// Chiffrement des sauvegardes — S5-23
//
// Une sauvegarde contient TOUTE la base : noms, adresses, emails des
// citoyen·nes. Elle quitte la base pour un autre stockage : si ce
// stockage fuyait (clé d'accès volée, bucket rendu public par
// erreur…), le fichier ne doit rien révéler. On le chiffre donc AVANT
// l'envoi, avec une phrase secrète que le stockage ne connaît pas.
//
// Analogie : on n'envoie pas le double des clés de la mairie par la
// poste dans une enveloppe transparente — on les met dans un coffret
// à code, et le code ne voyage jamais avec le coffret.
//
// Algorithme : AES-256-GCM (Node, module crypto, sans dépendance).
// GCM chiffre ET signe : un fichier abîmé ou trafiqué est refusé au
// déchiffrement, au lieu de restaurer une base corrompue.
//
// Format du fichier .enc :
//   « SENLISBK1 » (9 octets, pour reconnaître le format)
//   + sel (16 octets) + IV (12 octets)
//   + données chiffrées
//   + étiquette d'authentification GCM (16 octets, à la fin)
// ══════════════════════════════════════════════════════════

import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

const MAGIC = Buffer.from('SENLISBK1');
const SALT_LENGTH = 16;
const IV_LENGTH = 12; // taille recommandée pour GCM
const TAG_LENGTH = 16;
const HEADER_LENGTH = MAGIC.length + SALT_LENGTH + IV_LENGTH;

// scrypt transforme la phrase secrète en clé de 256 bits. Il est
// volontairement coûteux (≈ 32 Mo de mémoire) : essayer des milliards
// de phrases sur un fichier volé devient hors de prix.
// Le sel, tiré au hasard à chaque sauvegarde, garantit que deux
// fichiers n'utilisent jamais la même clé.
const SCRYPT_OPTIONS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function deriveKey(passphrase, salt) {
  return scryptAsync(passphrase, salt, 32, SCRYPT_OPTIONS);
}

/**
 * Chiffre `source` vers `destination` (fichier .enc).
 * Lu et écrit au fil de l'eau : un gros fichier ne charge pas la mémoire.
 */
export async function encryptFile(source, destination, passphrase) {
  const salt = randomBytes(SALT_LENGTH);
  const iv = randomBytes(IV_LENGTH);
  const key = await deriveKey(passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);

  await pipeline(
    createReadStream(source),
    cipher,
    // Générateur : en-tête d'abord, puis les morceaux chiffrés, puis
    // l'étiquette — disponible seulement une fois TOUT chiffré.
    async function* addHeaderAndTag(encrypted) {
      yield Buffer.concat([MAGIC, salt, iv]);
      for await (const chunk of encrypted) yield chunk;
      yield cipher.getAuthTag();
    },
    createWriteStream(destination),
  );
}

/**
 * Déchiffre un fichier .enc vers `destination`.
 * @throws {Error} code BACKUP_FORMAT (pas un fichier de sauvegarde) ou
 *   BACKUP_DECRYPT (phrase secrète fausse ou fichier abîmé) — dans ce
 *   cas, le fichier de sortie partiel est effacé.
 */
export async function decryptFile(source, destination, passphrase) {
  // L'en-tête est au début, l'étiquette à la fin : on lit les deux
  // directement, sans parcourir tout le fichier.
  const handle = await open(source, 'r');
  let header;
  let tag;
  let size;
  try {
    ({ size } = await handle.stat());
    if (size < HEADER_LENGTH + TAG_LENGTH) throw formatError();
    header = Buffer.alloc(HEADER_LENGTH);
    await handle.read(header, 0, HEADER_LENGTH, 0);
    tag = Buffer.alloc(TAG_LENGTH);
    await handle.read(tag, 0, TAG_LENGTH, size - TAG_LENGTH);
  } finally {
    await handle.close();
  }

  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw formatError();
  const salt = header.subarray(MAGIC.length, MAGIC.length + SALT_LENGTH);
  const iv = header.subarray(MAGIC.length + SALT_LENGTH);

  const key = await deriveKey(passphrase, salt);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  try {
    await pipeline(
      // `end` est INCLUS dans createReadStream : d'où le - 1
      createReadStream(source, { start: HEADER_LENGTH, end: size - TAG_LENGTH - 1 }),
      decipher,
      createWriteStream(destination),
    );
  } catch {
    // GCM ne vérifie l'étiquette qu'à la toute fin : une partie du
    // fichier a déjà pu être écrite. On l'efface pour ne jamais
    // laisser traîner une sauvegarde à moitié déchiffrée et non vérifiée.
    await rm(destination, { force: true });
    const error = new Error('Déchiffrement impossible : phrase secrète incorrecte ou fichier abîmé');
    error.code = 'BACKUP_DECRYPT';
    throw error;
  }
}

function formatError() {
  const error = new Error('Ce fichier n\'est pas une sauvegarde chiffrée de Senlis Participatif');
  error.code = 'BACKUP_FORMAT';
  return error;
}
