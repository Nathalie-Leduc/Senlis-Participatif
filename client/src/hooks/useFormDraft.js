// ══════════════════════════════════════════════════════════
// useFormDraft — sauvegarde automatique d'un formulaire (S5R2-13)
//
// Partagé par les formulaires d'administration (enquête, proposition).
// Trois règles, et c'est tout :
//  1. on n'enregistre RIEN tant que la personne n'a rien modifié
//     (sinon ouvrir puis quitter un formulaire vide laisserait un
//     « brouillon » vide, et un bandeau « Reprendre ? » absurde) ;
//  2. ensuite, CHAQUE modification est enregistrée aussitôt (pas de
//     délai : quitter la page juste après une frappe ne perd rien) ;
//  3. tant qu'un brouillon retrouvé attend la décision « Reprendre /
//     Repartir de zéro », on n'enregistre rien (on l'écraserait).
//
// Analogie : un enregistreur qui ne démarre qu'au premier mot, et qui
// se met en pause pendant qu'on décide quoi faire de l'ancienne bande.
//
// Usage :
//   const snapshot = useMemo(() => ({ form, appliedTemplateId }), [form, appliedTemplateId]);
//   const draft = useFormDraft({ userId, scope: 'survey-form:new', ready: !loading, snapshot, checkOnMount: !isEdit });
//   draft.pending  → { savedAt, data } à proposer, ou null
//   draft.check()  → cherche un brouillon (ex. après le chargement en modification)
//   draft.restore()→ renvoie les données retrouvées et ferme la question
//   draft.discard()→ efface le brouillon retrouvé
//   draft.clear()  → après un enregistrement réussi
//
// S5-24 (CI du 02/12) — règle 1 jugée sur le CONTENU, plus sur l'objet.
// Après « Recommencer à zéro », un rendu supplémentaire pouvait
// fabriquer un nouvel objet au contenu IDENTIQUE au point de départ
// ({ answers: {}, step: 0 }) : comparé par identité, il passait pour
// une modification, et un brouillon vide était réenregistré. Selon la
// vitesse de la machine, ce rendu venait avant ou après : le test
// passait sur un ordinateur, échouait sur GitHub.
// Analogie : comparer deux photocopies en lisant le texte, pas en
// regardant si c'est la même feuille.
// Une fois qu'un brouillon existe, CHAQUE changement est enregistré,
// même un retour au point de départ (sinon le brouillon garderait une
// modification annulée).
// ══════════════════════════════════════════════════════════

import { useState, useEffect, useRef, useCallback } from 'react';
import { saveDraft, loadDraft, clearDraft } from '../utils/draftStorage.js';

export function useFormDraft({ userId, scope, ready, snapshot, checkOnMount = false }) {
  // Initialisation « paresseuse » : en création, on cherche le brouillon
  // dès le premier rendu (pas d'effet → pas de rendu en double)
  const [pending, setPending] = useState(() => (checkOnMount ? loadDraft(userId, scope) : null));
  // Le formulaire « tel qu'il était » au départ (règle 1)
  const baselineRef = useRef(null); // contenu de départ (JSON), ou null
  const savedRef = useRef(false); // un brouillon a-t-il déjà été enregistré ?

  useEffect(() => {
    if (!ready || pending) return; // règle 3
    const content = JSON.stringify(snapshot);
    if (baselineRef.current === null) {
      baselineRef.current = content; // point de départ, rien à enregistrer
      savedRef.current = false;
      return;
    }
    // Règle 1 : rien de modifié par rapport au départ → rien à garder
    if (!savedRef.current && content === baselineRef.current) return;
    saveDraft(userId, scope, snapshot); // règle 2
    savedRef.current = true;
  }, [ready, pending, snapshot, userId, scope]);

  const check = useCallback(() => setPending(loadDraft(userId, scope)), [userId, scope]);

  const restore = useCallback(() => {
    const data = pending?.data ?? null;
    baselineRef.current = null; // le formulaire restauré devient le point de départ
    setPending(null);
    return data;
  }, [pending]);

  const discard = useCallback(() => {
    clearDraft(userId, scope);
    baselineRef.current = null;
    setPending(null);
  }, [userId, scope]);

  const clear = useCallback(() => clearDraft(userId, scope), [userId, scope]);

  return { pending, check, restore, discard, clear };
}
