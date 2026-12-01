// ══════════════════════════════════════════════════════════
// Informations légales — SOURCE UNIQUE (S5A-04)
//
// Les mentions légales et la politique de confidentialité lisent
// toutes leurs données ici. Pourquoi un fichier à part ?
//  1. Un changement (d'hébergeur, d'adresse de contact, de durée de
//     conservation) se fait à UN endroit, et les deux pages restent
//     cohérentes entre elles.
//  2. Les tests (LegalPages.test.jsx) vérifient ce fichier contre le
//     CODE réel : chaque donnée stockée dans le navigateur par
//     l'application doit être déclarée ici — on ne décrit que ce
//     qu'on fait, et on n'oublie rien de ce qu'on fait.
//
// Analogie : l'étiquette de composition d'un produit alimentaire.
// Elle doit être exacte ET complète — un ingrédient ajouté à la
// recette sans être ajouté à l'étiquette, c'est une faute.
//
// ⚠️ Toute évolution qui ajoute une donnée personnelle (un champ du
// profil, un nouveau service tiers, une nouvelle clé localStorage)
// doit mettre ce fichier à jour — c'est dans la Definition of Done.
// ══════════════════════════════════════════════════════════

/** Date de dernière mise à jour des deux pages (à changer à chaque modification de fond). */
export const LAST_UPDATED = '23 novembre 2026';

export const SITE = {
  name: 'Senlis Participatif',
  url: 'https://senlis-participatif.fr',
};

/**
 * Adresse de contact pour les demandes RGPD et les signalements.
 * ⚠️ À créer chez OVH (redirection email gratuite du domaine) vers
 * ta boîte personnelle AVANT la mise en ligne.
 */
export const CONTACT_EMAIL = 'contact@senlis-participatif.fr';

/**
 * Éditeur du site.
 *
 * name: null → mode « éditeur non professionnel » prévu par la LCEN
 * (loi n° 2004-575 du 21 juin 2004) : une personne physique qui édite
 * un site à titre non professionnel peut ne publier que les
 * coordonnées de son hébergeur, À CONDITION d'avoir communiqué son
 * identité complète à celui-ci (c'est le cas : le compte Clever Cloud
 * est à ton nom).
 *
 * Pour afficher ton nom à la place, remplace null par
 * 'Prénom Nom' — la page bascule automatiquement.
 * Le jour où la mairie reprend le site, c'est elle qui devient
 * éditrice : ce bloc sera à réécrire entièrement (Lot 3).
 */
export const EDITOR = {
  name: null,
  status: 'Personne physique, à titre non professionnel',
};

/** Hébergeur (mention obligatoire — LCEN). Vérifié le 25/09/2026 sur clever.cloud/fr/mentions-legales. */
export const HOST = {
  name: 'Clever Cloud SAS',
  address: '4 rue Voltaire, 44000 Nantes, France',
  phone: '02 85 52 07 69',
  registration: 'RCS Nantes 524 172 699',
  dataLocation: 'Données hébergées en France',
};

/**
 * Destinataires des données : qui, en dehors de l'éditeur, voit passer
 * quoi (RGPD art. 13.1.e). Ordre : sous-traitants d'abord, services
 * appelés directement par le navigateur ensuite.
 */
export const RECIPIENTS = [
  {
    name: 'Clever Cloud SAS (Nantes, France)',
    role: 'Hébergement du site, de l’API et de la base de données (sous-traitant)',
    data: 'Toutes les données du service, stockées en France',
  },
  {
    name: 'Brevo — Sendinblue SAS (Paris, France)',
    role: 'Envoi des emails du service (sous-traitant)',
    data: 'Votre adresse email et le contenu du message (lien de vérification, code de connexion…)',
  },
  {
    // S5R2-07 : seulement si la lecture au survol est activée ET qu'une
    // voix naturelle est choisie. Groupe américain : on le dit.
    name: 'Microsoft Ireland Operations Ltd — Azure AI Speech (centre de données en France)',
    role: 'Voix naturelles de la lecture au survol, si vous l’activez et choisissez une voix « naturelle » (sous-traitant)',
    data: 'Uniquement le texte public lu à voix haute (titres, paragraphes, boutons, et pour un champ de formulaire : son nom, son indication et les choix proposés) — jamais les pages de compte ou d’administration, ni ce que vous tapez ou choisissez dans un champ (seulement « rempli » ou « un choix est fait »), ni votre identité : la demande passe par notre serveur. Selon Microsoft, ni le texte ni l’audio produit ne sont conservés dans ses journaux. Microsoft étant un groupe américain, un accès depuis les États-Unis ne peut être exclu ; il est encadré par le cadre de protection des données UE–États-Unis. Pour l’éviter, choisissez une « voix de cet appareil » : rien ne sort alors de votre navigateur',
  },
  {
    name: 'Fondation OpenStreetMap (Royaume-Uni)',
    role: 'Fonds de carte affichés par votre navigateur',
    data: 'Votre adresse IP et les zones de carte consultées — le Royaume-Uni bénéficie d’une décision d’adéquation de la Commission européenne',
  },
  {
    name: 'API Découpage administratif — geo.api.gouv.fr (DINUM, État français)',
    role: 'Suggestions de communes pendant la saisie de certaines réponses d’enquête',
    data: 'Votre adresse IP et les lettres tapées dans le champ « ville »',
  },
];

/**
 * Données stockées DANS VOTRE NAVIGATEUR (localStorage /
 * sessionStorage). Aucune n'exige de consentement : toutes sont
 * strictement nécessaires au service ou choisies par l'utilisateur
 * (exemptions de l'art. 82 de la loi Informatique et Libertés,
 * délibération CNIL n° 2020-091).
 *
 * `key` doit correspondre EXACTEMENT à la clé utilisée dans le code :
 * le test LegalPages.test.jsx le vérifie dans les deux sens. Une clé
 * qui se termine par « * » est une FAMILLE de clés de même préfixe
 * (ex. un brouillon par compte et par formulaire, S5R2-13).
 */
export const BROWSER_STORAGE = [
  {
    key: 'token',
    storage: 'localStorage',
    purpose: 'Vous garder connecté·e (jeton de session)',
    duration: '7 heures, ou jusqu’à la déconnexion',
  },
  {
    key: 'trustedDeviceToken',
    storage: 'localStorage',
    purpose: 'Comptes administrateurs : éviter de redemander le code de connexion sur ce navigateur',
    duration: '1 heure',
  },
  {
    key: 'senlis-a11y-settings',
    storage: 'localStorage',
    purpose: 'Mémoriser vos réglages d’accessibilité (taille du texte, contraste…)',
    duration: 'Jusqu’à ce que vous les réinitialisiez',
  },
  {
    // S5R2-07
    key: 'senlis:lecture',
    storage: 'localStorage',
    purpose: 'Mémoriser la voix et la vitesse choisies pour la lecture au survol',
    duration: 'Jusqu’à ce que vous effaciez les données du site',
  },
  {
    key: 'senlis:registerDraft',
    storage: 'sessionStorage',
    purpose: 'Garder votre saisie du formulaire d’inscription (jamais le mot de passe) si la page se recharge',
    duration: 'Jusqu’à la fermeture de l’onglet, ou la fin de l’inscription',
  },
  {
    key: 'senlis:pendingVote',
    storage: 'sessionStorage',
    purpose: 'Retenir un vote cliqué avant la connexion, pour l’enregistrer juste après',
    duration: 'Jusqu’à la fermeture de l’onglet',
  },
  {
    // S5R2-13 : un brouillon par compte et par formulaire
    key: 'senlis:draft:*',
    storage: 'localStorage',
    purpose: 'Garder une saisie en cours (réponses à une enquête commencée ; pour l’administration, enquête ou proposition en préparation) pour la reprendre plus tard sur ce navigateur — rien n’est envoyé avant que vous validiez',
    duration: 'Jusqu’à l’envoi, la déconnexion, ou 7 jours au plus',
  },
];

/**
 * Durées de conservation (RGPD art. 13.2.a).
 * Appliquées automatiquement par api/src/services/retention.js
 * (npm run purge, une fois par jour) — si tu changes une durée ici,
 * change-la aussi là-bas, et inversement.
 */
export const RETENTION = [
  // S5R2-09 : deux emails avant la suppression d'un compte inactif
  { data: 'Compte et profil déclaré', duration: 'Jusqu’à la suppression du compte, ou 3 ans sans connexion (après deux emails d’avertissement : 30 jours, puis 7 jours avant)' },
  { data: 'Votes', duration: 'Supprimés avec le compte' },
  { data: 'Réponses aux enquêtes', duration: 'Détachées du compte à sa suppression, puis conservées de façon anonyme pour ne pas fausser les résultats' },
  { data: 'Liens reçus par email (vérification, mot de passe)', duration: 'Valables 1 heure, à usage unique, puis effacés sous 24 heures' },
  { data: 'Code de connexion administrateur', duration: 'Valable 10 minutes, à usage unique, puis effacé sous 24 heures' },
  // S5R-13b : limite de 10 essais par heure et par compte
  { data: 'Nombre d’essais de connexion manqués (sans l’adresse en clair)', duration: '1 heure, pour bloquer les tentatives d’intrusion, puis effacé chaque nuit' },
  { data: 'Journaux techniques du serveur (adresse IP, page demandée)', duration: '1 an au plus, pour la sécurité du service' },
  { data: 'Journal des actions d’administration (comptes administrateurs uniquement)', duration: '6 mois' },
];

export const CNIL = {
  complaintUrl: 'https://www.cnil.fr/fr/plaintes',
};

/**
 * Accessibilité (S5A-07) — affichée en pied de page ET dans la
 * déclaration d'accessibilité : une seule source pour les deux.
 *
 * « non conforme » est la seule mention HONNÊTE tant qu'aucun audit
 * complet selon le RGAA (106 critères, sur un échantillon de pages)
 * n'a été réalisé — c'est la règle fixée par le RGAA lui-même, même
 * si beaucoup de critères sont déjà respectés. Après un audit, passer
 * à « partiellement conforme » (taux ≥ 50 %) ou « totalement conforme »
 * et renseigner `auditDate` et `rate`.
 */
export const ACCESSIBILITY = {
  status: 'non conforme',
  standard: 'RGAA version 4.1.2',
  auditDate: null, // ex. '15 janvier 2027'
  rate: null,      // ex. '87 %'
  declarationDate: '28 septembre 2026',
};
