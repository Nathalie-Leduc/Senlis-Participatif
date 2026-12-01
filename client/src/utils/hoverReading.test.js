// Tests — lecture au survol : QUOI lire (S5R2-07, recette du 08/10)
import { describe, it, expect, beforeEach } from 'vitest';
import {
  readableTarget, isPrivatePath, cleanTextForSpeech, fitForSpeech, frenchBrowserVoices, speakableText,
} from './hoverReading.js';

/** Construit un morceau de page et renvoie l'élément désigné par data-t */
function page(html) {
  document.body.innerHTML = html;
  return (name) => document.querySelector(`[data-t="${name}"]`);
}

describe('readableTarget', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('un paragraphe : son texte', () => {
    const $ = page('<p data-t="p">Bienvenue à Senlis</p>');
    expect(readableTarget($('p'))).toEqual({ element: $('p'), text: 'Bienvenue à Senlis' });
  });

  it('un morceau de phrase (<strong>) : toute la phrase', () => {
    const $ = page('<p data-t="p">Vote <strong data-t="s">ouvert</strong> jusqu’au 30</p>');
    expect(readableTarget($('s')).text).toBe('Vote ouvert jusqu’au 30');
  });

  it('un lien ou un bouton se lit en entier, même survolé sur son icône', () => {
    const $ = page('<a href="/carte" data-t="a"><span data-t="icone">🗺️</span> Voir la carte</a>');
    expect(readableTarget($('icone')).text).toBe('Voir la carte');
  });

  it('un conteneur sans texte à lui (marge, grille, décor) : rien', () => {
    const $ = page('<div data-t="grille"><article><h2>Titre</h2><p>Texte</p></article></div>');
    expect(readableTarget($('grille'))).toBeNull();
  });

  it('ni ce qui est marqué data-no-read ou aria-hidden', () => {
    const $ = page(`
      <span data-no-read data-t="pseudo">Nath</span>
      <span aria-hidden="true" data-t="deco">✨ décor</span>`);
    expect(readableTarget($('pseudo'))).toBeNull();
    expect(readableTarget($('deco'))).toBeNull();
  });

  // ── Champs de formulaire (recette du 01/12) ───────────────────────
  // Décrits (nom, type, indication grisée, choix possibles), mais ce
  // qui a été TAPÉ ou CHOISI n'est jamais lu (règle de S5R2-07)

  it('un champ vide : son nom, son type et son indication grisée', () => {
    const $ = page(`<label><span>Confirmer le mot de passe</span>
      <input data-t="mdp" type="password" placeholder="Retapez le même mot de passe" /></label>`);
    expect(readableTarget($('mdp')).text)
      .toBe('Confirmer le mot de passe. Champ de mot de passe, vide. Indication : Retapez le même mot de passe.');
  });

  it('un champ rempli : « rempli », JAMAIS ce qui a été tapé', () => {
    const $ = page(`<label><span>Adresse email</span>
      <input data-t="email" type="email" value="nath@exemple.fr" /></label>
      <label><span>Mot de passe</span><input data-t="mdp" type="password" value="secret-très-long" /></label>`);
    expect(readableTarget($('email')).text).toBe('Adresse email. Champ de saisie, rempli.');
    expect(readableTarget($('mdp')).text).toBe('Mot de passe. Champ de mot de passe, rempli.');
    expect(readableTarget($('email')).text).not.toContain('nath');
    expect(readableTarget($('mdp')).text).not.toContain('secret');
  });

  it('une liste déroulante : son nom, TOUS les choix possibles, l\'invite, puis le texte d\'aide', () => {
    const $ = page(`<label data-t="label"><span data-t="titre">Votre situation</span>
      <select data-t="liste">
        <option value="" disabled selected>Choisissez votre situation</option>
        <option value="CENTRE">J'habite le centre historique</option>
        <option value="AUTRE">J'habite un autre quartier de Senlis</option>
        <option value="HORS">J'habite hors de Senlis</option>
      </select>
      <span data-t="aide">Sert à cibler certaines enquêtes.</span></label>`);
    const attendu = "Votre situation. Liste de 3 choix : J'habite le centre historique, "
      + "J'habite un autre quartier de Senlis, J'habite hors de Senlis. Choisissez votre situation. "
      + 'Sert à cibler certaines enquêtes.';
    // Même lecture, qu'on survole la liste, son titre ou son texte d'aide
    expect(readableTarget($('liste')).text).toBe(attendu);
    expect(readableTarget($('titre')).text).toBe(attendu);
    expect(readableTarget($('aide')).text).toBe(attendu);
  });

  it('une liste où un choix est fait : « Un choix est fait », jamais lequel', () => {
    const $ = page(`<label><span>Votre situation</span><select data-t="liste">
      <option value="">Choisissez</option><option value="CENTRE" selected>Le centre historique</option>
      <option value="HORS">Hors de Senlis</option></select></label>`);
    expect(readableTarget($('liste')).text)
      .toBe('Votre situation. Liste de 2 choix : Le centre historique, Hors de Senlis. Un choix est fait.');
  });

  it('un choix d\'une liste ouverte (si le navigateur signale son survol) : son texte', () => {
    const $ = page('<select><option data-t="o" value="X">Une autre ville</option></select>');
    expect(readableTarget($('o')).text).toBe('Une autre ville');
  });

  it('une case à cocher : son état, puis son texte', () => {
    const $ = page(`<label><input data-t="case" type="checkbox" /> Je travaille à Senlis</label>
      <label><input data-t="cochee" type="checkbox" checked /> J'accepte</label>`);
    expect(readableTarget($('case')).text).toBe('Case non cochée. Je travaille à Senlis');
    expect(readableTarget($('cochee')).text).toBe("Case cochée. J'accepte");
  });

  it('un champ sans étiquette qui l\'englobe : <label for>, sinon aria-label', () => {
    const $ = page(`<label for="ville">Ville</label><input id="ville" data-t="v" placeholder="Senlis" />
      <input data-t="r" aria-label="Rechercher" />`);
    expect(readableTarget($('v')).text).toBe('Ville. Champ de saisie, vide. Indication : Senlis.');
    expect(readableTarget($('r')).text).toBe('Rechercher. Champ de saisie, vide.');
  });

  it('un champ caché : rien', () => {
    const $ = page('<input data-t="h" type="hidden" value="jeton" />');
    expect(readableTarget($('h'))).toBeNull();
  });

  it('une image : son texte alternatif ; une image décorative (alt vide) : rien', () => {
    const $ = page('<img data-t="i" alt="Cathédrale de Senlis" /><img data-t="d" alt="" />');
    expect(readableTarget($('i')).text).toBe('Cathédrale de Senlis');
    expect(readableTarget($('d'))).toBeNull();
  });

  it('le texte d\'un bloc : des espaces entre les blocs, le contenu exclu ignoré', () => {
    const $ = page('<li data-t="li"><h3>Parking</h3><p>120 places</p><span data-no-read>secret</span></li>');
    expect(speakableText($('li'))).toBe('Parking 120 places');
  });
});

describe('isPrivatePath', () => {
  it('pages de compte et d\'administration : jamais de lecture', () => {
    expect(isPrivatePath('/mon-compte')).toBe(true);
    expect(isPrivatePath('/admin/enquetes/12')).toBe(true);
    expect(isPrivatePath('/reset-password')).toBe(true);
  });
  it('pages publiques : lecture permise (et « /administration » n\'est pas « /admin »)', () => {
    expect(isPrivatePath('/')).toBe(false);
    expect(isPrivatePath('/propositions/3')).toBe(false);
    expect(isPrivatePath('/administration')).toBe(false);
  });
});

describe('préparation du texte', () => {
  it('retire émojis et flèches, réduit les espaces', () => {
    expect(cleanTextForSpeech('🦌  Senlis ♿ Participatif → ')).toBe('Senlis Participatif');
    expect(cleanTextForSpeech('👩‍👩‍👧 Famille 🇫🇷')).toBe('Famille');
  });

  it('coupe un texte trop long à la fin d\'une phrase, sinon d\'un mot', () => {
    const phrases = `${'Une phrase assez longue pour remplir. '.repeat(20)}`;
    const cut = fitForSpeech(phrases, 100);
    expect(cut.length).toBeLessThanOrEqual(100);
    expect(cut.endsWith('.')).toBe(true);
    expect(fitForSpeech('mot '.repeat(50), 40)).toMatch(/mot…$/);
    expect(fitForSpeech('court', 40)).toBe('court');
  });
});

describe('frenchBrowserVoices', () => {
  it('seulement le français, les voix naturelles en premier', () => {
    const voices = [
      { name: 'Microsoft Hortense', lang: 'fr-FR' },
      { name: 'Samantha', lang: 'en-US' },
      { name: 'Microsoft Denise Online (Natural)', lang: 'fr-FR' },
      { name: 'Google français', lang: 'fr-FR' },
    ];
    expect(frenchBrowserVoices(voices).map((v) => v.name)).toEqual([
      'Microsoft Denise Online (Natural)', 'Google français', 'Microsoft Hortense',
    ]);
  });
});
