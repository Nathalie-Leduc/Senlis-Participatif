// ══════════════════════════════════════════════════════════
// Garde-fou — le code respecte la CSP du site (S5-24)
//
// La CSP (client/Caddyfile) dit au navigateur : « n'accepte QUE ces
// sources ». Si le code utilise autre chose, rien ne casse en
// développement (Vite n'envoie pas la CSP)… mais la page casse en
// production. C'est arrivé pendant S5-24 : la page des parkings
// écrivait une balise style en ligne, bloquée par la CSP.
//
// Ce test lit le code source et la CSP, et vérifie qu'ils s'accordent.
// Analogie : relire la liste des invités avant la fête, plutôt que de
// découvrir à la porte qu'un ami n'y figure pas.
// ══════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const SRC = path.join(process.cwd(), 'src');
const CADDYFILE = readFileSync(path.join(process.cwd(), 'Caddyfile'), 'utf8');

// Tous les fichiers .js / .jsx du site, sans les tests
function sourceFiles(dir = SRC) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(js|jsx)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}
const FILES = sourceFiles().map((file) => ({ file: path.relative(SRC, file), code: readFileSync(file, 'utf8') }));

// La CSP, découpée en directives : { 'img-src': ["'self'", 'data:', …], … }
function parseCsp() {
  const header = CADDYFILE.match(/Content-Security-Policy "([^"]+)"/)[1]
    // Le Caddyfile lit l'adresse de l'API dans une variable : on prend la valeur par défaut
    .replace(/\{\$SENLIS_API_ORIGIN:([^}]+)\}/g, '$1');
  return Object.fromEntries(header.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
}
const CSP = parseCsp();

const offenders = (regex) => FILES.filter(({ code }) => regex.test(code)).map(({ file }) => file);

describe('CSP du site — le code s\'y conforme', () => {
  it('scripts : uniquement les nôtres, jamais d\'eval ni de code en ligne', () => {
    expect(CSP['script-src']).toEqual(["'self'"]);
    expect(offenders(/\beval\s*\(|new Function\s*\(/)).toEqual([]);
    expect(offenders(/dangerouslySetInnerHTML/)).toEqual([]);
  });

  it('aucune balise style en ligne dans le JSX (style-src \'self\')', () => {
    expect(CSP['style-src']).toEqual(["'self'"]);
    // <style> ou <style …> en JSX ; les attributs style={{…}} restent permis
    expect(offenders(/<style[\s>]/)).toEqual([]);
  });

  it('chaque site appelé par fetch() figure dans connect-src', () => {
    const origins = new Set(FILES.flatMap(({ code }) =>
      [...code.matchAll(/fetch\(\s*[`'"](https:\/\/[^/`'"$]+)/g)].map((m) => m[1])));
    expect(origins.size).toBeGreaterThan(0); // le test lit bien quelque chose
    for (const origin of origins) expect(CSP['connect-src']).toContain(origin);
  });

  it('les tuiles de carte (TileLayer url=…) figurent dans img-src', () => {
    const tiles = new Set(FILES.flatMap(({ code }) =>
      [...code.matchAll(/url="(https:\/\/[^/{"]+)/g)].map((m) => m[1])));
    expect(tiles.size).toBeGreaterThan(0);
    for (const origin of tiles) expect(CSP['img-src']).toContain(origin);
  });

  it('l\'API (production) est autorisée pour les appels et les images', () => {
    expect(CSP['connect-src']).toContain('https://api.senlis-participatif.fr');
    expect(CSP['img-src']).toContain('https://api.senlis-participatif.fr');
  });

  it('protections de base : pas d\'objets, pas d\'affichage dans un cadre, HTTPS', () => {
    expect(CSP['object-src']).toEqual(["'none'"]);
    expect(CSP['frame-ancestors']).toEqual(["'none'"]);
    expect(CSP).toHaveProperty('upgrade-insecure-requests');
    expect(CADDYFILE).toMatch(/Strict-Transport-Security "max-age=31536000; includeSubDomains"/);
  });
});
