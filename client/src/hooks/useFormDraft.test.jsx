// ══════════════════════════════════════════════════════════
// Tests — useFormDraft (S5R2-13, corrigé en S5-24)
//
// Le cas qui échouait sur GitHub et pas sur l'ordinateur : un rendu
// supplémentaire qui fabrique un NOUVEL objet au contenu identique au
// point de départ. Ici on le provoque volontairement, sans dépendre de
// la vitesse de la machine.
// ══════════════════════════════════════════════════════════

import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useFormDraft } from './useFormDraft.js';
import { loadDraft } from '../utils/draftStorage.js';

const USER = 'u1';
const SCOPE = 'essai';
const draftOf = (snapshot) => renderHook(
  (props) => useFormDraft({ userId: USER, scope: SCOPE, ready: true, ...props }),
  { initialProps: { snapshot } },
);

beforeEach(() => localStorage.clear());

describe('useFormDraft', () => {
  it('un nouvel objet au MÊME contenu que le départ n\'est pas une modification', () => {
    const { rerender } = draftOf({ answers: {}, step: 0 });
    rerender({ snapshot: { answers: {}, step: 0 } }); // autre objet, même contenu
    expect(loadDraft(USER, SCOPE)).toBeNull();
  });

  it('une vraie modification est enregistrée', () => {
    const { rerender } = draftOf({ answers: {}, step: 0 });
    rerender({ snapshot: { answers: { q1: 'Oui' }, step: 1 } });
    expect(loadDraft(USER, SCOPE).data).toEqual({ answers: { q1: 'Oui' }, step: 1 });
  });

  it('modifier puis revenir au départ : le brouillon suit (pas de modification annulée qui reste)', () => {
    const { rerender } = draftOf({ answers: {}, step: 0 });
    rerender({ snapshot: { answers: { q1: 'Oui' }, step: 1 } });
    rerender({ snapshot: { answers: {}, step: 0 } });
    expect(loadDraft(USER, SCOPE).data).toEqual({ answers: {}, step: 0 });
  });

  it('« Repartir de zéro » (discard) puis rendu identique : aucun brouillon recréé', () => {
    const { result, rerender } = draftOf({ answers: {}, step: 0 });
    rerender({ snapshot: { answers: { q1: 'Oui' }, step: 1 } });
    act(() => result.current.discard());
    rerender({ snapshot: { answers: {}, step: 0 } }); // le nouveau départ…
    rerender({ snapshot: { answers: {}, step: 0 } }); // … et un rendu de plus
    expect(loadDraft(USER, SCOPE)).toBeNull();
  });
});
