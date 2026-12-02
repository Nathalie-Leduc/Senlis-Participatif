// Tests — greffon « indices de chargement » (S5-24, polices retirées le 02/12)
import { describe, it, expect } from 'vitest';
import { earlyHintTags } from './earlyHints.js';

describe('earlyHintTags', () => {
  it('prépare la connexion à l\'API : l\'origine seule, en mode anonyme (crossorigin)', () => {
    const [preconnect] = earlyHintTags('https://api.senlis-participatif.fr/api/v1');
    expect(preconnect.attrs).toEqual({ rel: 'preconnect', href: 'https://api.senlis-participatif.fr', crossorigin: '' });
    // Dans <head>, APRÈS <meta charset> (qui doit rester en tête de page)
    expect(preconnect.injectTo).toBe('head');
  });

  it('plus aucun préchargement de police (Firefox les téléchargeait deux fois)', () => {
    expect(earlyHintTags('https://api.senlis-participatif.fr/api/v1').some((t) => t.attrs.as === 'font')).toBe(false);
  });

  it('sans VITE_API_URL (essai local) : aucune balise', () => {
    expect(earlyHintTags(undefined)).toEqual([]);
  });
});
