// ══════════════════════════════════════════════════════════
// Greffon Vite « indices de chargement » — S5-24 (piste Lighthouse)
//
// Au premier affichage, le navigateur découvre les choses en cascade :
// index.html → le JS → l'API. Ce greffon ajoute dans index.html, au
// moment du build :
//
//   <link rel="preconnect" href="https://api.senlis-participatif.fr" crossorigin>
//     → « tu vas parler à l'API : ouvre la connexion (DNS, TLS) dès
//       maintenant ». Gagne un ou deux allers-retours réseau.
//
// Analogie : au restaurant, prévenir la cuisine dès l'arrivée qu'on
// commandera — le four chauffe pendant qu'on lit la carte.
//
// « crossorigin » : les appels à l'API se font sans cookies (mode CORS
// « anonyme ») ; sans cet attribut, le navigateur ne réutiliserait pas
// la connexion préparée.
//
// ── Recette du 02/12 : plus de préchargement des polices ──
// Le greffon préchargeait aussi les deux polices principales. Chrome
// s'en servait ; Firefox, lui, ne rapprochait pas le fichier préchargé
// de celui demandé par la feuille de style (« ressource préchargée non
// utilisée ») — donc deux téléchargements au lieu d'un. Le gain était
// faible : la feuille de style arrive très tôt, et font-display: swap
// affiche le texte tout de suite avec une police de secours. Retiré.
// ══════════════════════════════════════════════════════════

/**
 * Les balises à ajouter. Fonction pure, testée sans lancer Vite.
 * @param {string|undefined} apiUrl VITE_API_URL (ex. https://api.…/api/v1)
 */
export function earlyHintTags(apiUrl) {
  if (!apiUrl) return [];
  // preconnect ne veut que l'origine (protocole + hôte), pas le chemin
  const { origin } = new URL(apiUrl);
  return [{ tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head' }];
}

export default function earlyHints() {
  let apiUrl;
  return {
    name: 'senlis-early-hints',
    apply: 'build', // en développement, Vite sert tout depuis localhost : inutile
    configResolved(config) {
      apiUrl = config.env.VITE_API_URL;
    },
    transformIndexHtml: {
      order: 'post',
      handler() {
        return earlyHintTags(apiUrl);
      },
    },
  };
}
