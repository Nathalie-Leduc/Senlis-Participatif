// ══════════════════════════════════════════════════════════
// Greffon Vite « indices de chargement » — S5-24 (piste Lighthouse)
//
// Au premier affichage, le navigateur découvre les choses en cascade :
// index.html → le JS et le CSS → (le CSS) les polices → (le JS) l'API.
// Chaque étape attend la précédente. Ce greffon ajoute dans index.html,
// au moment du build, deux sortes d'indices :
//
//   <link rel="preconnect" href="https://api.senlis-participatif.fr" crossorigin>
//     → « tu vas parler à l'API : ouvre la connexion (DNS, TLS) dès
//       maintenant ». Gagne une ou deux allers-retours réseau.
//   <link rel="preload" href="/assets/public-sans-latin-…woff2" as="font" …>
//     → « tu auras besoin de cette police : télécharge-la sans attendre
//       d'avoir lu le CSS ». Le texte s'affiche plus vite, sans saut.
//
// Analogie : au restaurant, commander le dessert en même temps que le
// plat — il arrive au bon moment au lieu d'attendre qu'on le demande.
//
// Seules les polices « latin » des deux familles sont préchargées : le
// français courant n'utilise qu'elles. Les variantes « latin-ext »
// (lettres d'Europe de l'Est…) restent chargées à la demande.
// « crossorigin » est obligatoire : sans lui, le navigateur ouvre une
// seconde connexion et télécharge la police deux fois.
// ══════════════════════════════════════════════════════════

// Polices préchargées : nom du fichier produit par Vite (avec empreinte)
export const PRELOADED_FONTS = /(?:^|\/)(fraunces-latin-opsz|public-sans-latin-wght)-normal-[\w-]+\.woff2$/;

/**
 * Les balises à ajouter. Fonction pure, testée sans lancer Vite.
 * @param {string|undefined} apiUrl VITE_API_URL (ex. https://api.…/api/v1)
 * @param {string[]} fileNames fichiers produits par le build
 */
export function earlyHintTags(apiUrl, fileNames) {
  const tags = [];

  if (apiUrl) {
    // preconnect ne veut que l'origine (protocole + hôte), pas le chemin
    const { origin } = new URL(apiUrl);
    tags.push({ tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head' });
  }

  for (const name of fileNames.filter((f) => PRELOADED_FONTS.test(f)).sort()) {
    tags.push({
      tag: 'link',
      attrs: { rel: 'preload', href: `/${name}`, as: 'font', type: 'font/woff2', crossorigin: '' },
      injectTo: 'head',
    });
  }
  return tags;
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
      order: 'post', // après Vite : les noms définitifs des fichiers sont connus
      handler(_html, ctx) {
        return earlyHintTags(apiUrl, Object.keys(ctx.bundle ?? {}));
      },
    },
  };
}
