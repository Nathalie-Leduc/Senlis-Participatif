// Tests — greffon « indices de chargement » (S5-24)
import { describe, it, expect } from 'vitest';
import { earlyHintTags } from './earlyHints.js';

const FILES = [
  'assets/index-COFUPKDO.js',
  'assets/fraunces-latin-ext-opsz-normal-CJcjJNj7.woff2',
  'assets/fraunces-latin-opsz-normal-DihXLNYH.woff2',
  'assets/public-sans-latin-ext-wght-normal-MQgHevqp.woff2',
  'assets/public-sans-latin-wght-normal-DdeTHZLK.woff2',
];

describe('earlyHintTags', () => {
  it('prépare la connexion à l\'API : l\'origine seule, en mode anonyme (crossorigin)', () => {
    const [preconnect] = earlyHintTags('https://api.senlis-participatif.fr/api/v1', []);
    expect(preconnect.attrs).toEqual({ rel: 'preconnect', href: 'https://api.senlis-participatif.fr', crossorigin: '' });
    // Dans <head>, APRÈS <meta charset> (qui doit rester en tête de page)
    expect(preconnect.injectTo).toBe('head');
  });

  it('précharge les deux polices « latin », pas les variantes « latin-ext »', () => {
    const fonts = earlyHintTags(undefined, FILES).map((t) => t.attrs.href);
    expect(fonts).toEqual([
      '/assets/fraunces-latin-opsz-normal-DihXLNYH.woff2',
      '/assets/public-sans-latin-wght-normal-DdeTHZLK.woff2',
    ]);
  });

  it('police préchargée : type woff2 et crossorigin (sinon téléchargée deux fois)', () => {
    const [font] = earlyHintTags(undefined, FILES);
    expect(font.attrs).toMatchObject({ rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '' });
  });

  it('sans VITE_API_URL (essai local) : pas de preconnect', () => {
    expect(earlyHintTags(undefined, []).length).toBe(0);
  });
});
