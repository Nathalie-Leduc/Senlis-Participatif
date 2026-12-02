// ══════════════════════════════════════════════════════════
// Service Email — Nodemailer
//
// Ce fichier ne connaît NI Mailtrap NI Brevo. Il lit les
// variables SMTP_* depuis l'environnement. La bascule
// dev → prod = changer le .env, zéro ligne de code.
//
// Mailtrap (dev) : boîte aux lettres de test, rien ne part
// vers de vrais destinataires → on teste le rendu sans risque.
// Brevo (prod) : envoi réel, SPF/DKIM à configurer.
// ══════════════════════════════════════════════════════════

import nodemailer from 'nodemailer';

const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
const EMAIL_FROM = process.env.EMAIL_FROM || 'Senlis Participatif <no-reply@senlis-participatif.fr>';

/**
 * Réglages SMTP (fonction pure, testée).
 *
 * S5-24 — requireTLS en production : sur le port 587, la connexion
 * commence en clair, puis passe en chiffré (STARTTLS) SI le serveur le
 * propose. Un intermédiaire malveillant pourrait effacer cette
 * proposition : Nodemailer enverrait alors l'identifiant et la clé
 * Brevo… en clair. Avec requireTLS, pas de chiffrement = pas d'envoi.
 *
 * Analogie : refuser de dicter un code par téléphone si l'on n'est pas
 * sûr que la ligne est sécurisée, plutôt que de le dicter quand même.
 *
 * En développement (Mailtrap) et en test, le réglage reste souple.
 */
export function smtpOptions(env = process.env) {
  return {
    host: env.SMTP_HOST,
    port: parseInt(env.SMTP_PORT || '2525', 10),
    requireTLS: env.NODE_ENV === 'production',
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  };
}

// Crée le transporteur SMTP une seule fois (connexion réutilisée)
const transporter = nodemailer.createTransport(smtpOptions());

/**
 * Adresse masquée pour les journaux du serveur (S5A-06, minimisation) :
 * « nathalie@exemple.fr » → « n***@exemple.fr ». Assez pour diagnostiquer
 * (« l'envoi vers le domaine exemple.fr échoue »), sans stocker l'adresse
 * complète dans des logs que l'hébergeur conserve jusqu'à un an.
 */
export function maskEmail(address) {
  const [local, domain] = String(address).split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

/**
 * Envoie un email. Ne lève JAMAIS d'erreur (un email raté ne doit pas
 * faire échouer une inscription), mais renvoie désormais le résultat :
 * true si le serveur SMTP a accepté le message, false sinon.
 *
 * S5A-05 : la purge des comptes inactifs a besoin de savoir si
 * l'avertissement est VRAIMENT parti — on ne supprime jamais un compte
 * dont le titulaire n'a pas pu être prévenu. Les autres appelants
 * ignorent simplement la valeur de retour (rien ne change pour eux).
 *
 * @returns {Promise<boolean>}
 */
async function sendEmail({ to, subject, html }) {
  try {
    const info = await transporter.sendMail({
      from: EMAIL_FROM,
      to,
      subject,
      html,
    });
    console.log(`📧 Email envoyé à ${maskEmail(to)} (${info.messageId})`);
    return true;
  } catch (err) {
    console.error(`❌ Échec envoi email à ${maskEmail(to)}:`, err.message);
    // On ne bloque pas l'inscription si l'email échoue,
    // mais on logue l'erreur pour investigation
    return false;
  }
}

// ── Gabarits d'emails ───────────────────────────────────

/**
 * Email de vérification d'adresse (inscription)
 */
export async function sendVerificationEmail(email, token) {
  const link = `${CLIENT_URL}/verification-email?token=${token}`;

  await sendEmail({
    to: email,
    subject: 'Confirmez votre inscription — Senlis Participatif',
    html: `
      <div style="font-family: 'Public Sans', Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px;">
        <h1 style="font-family: Georgia, serif; color: #26333A; font-size: 24px;">
          Bienvenue sur Senlis Participatif ! 🦌
        </h1>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          Pour activer votre compte et commencer à participer,
          cliquez sur le bouton ci-dessous :
        </p>
        <a href="${link}" style="
          display: inline-block;
          background: #1E5F7C;
          color: #fff;
          padding: 14px 28px;
          border-radius: 12px;
          text-decoration: none;
          font-weight: 700;
          font-size: 16px;
          margin: 16px 0;
        ">Vérifier mon email</a>
        <p style="color: #6B6257; font-size: 14px;">
          Ce lien expire dans 1 heure. Si vous n'avez pas créé de
          compte, ignorez simplement cet email.
        </p>
        <hr style="border: none; border-top: 1px solid #e3dcce; margin: 24px 0;" />
        <p style="color: #B9B2A4; font-size: 12px;">
          Senlis Participatif — Plateforme citoyenne indépendante
        </p>
      </div>
    `,
  });
}

/**
 * Email de réinitialisation de mot de passe
 */
export async function sendResetPasswordEmail(email, token) {
  const link = `${CLIENT_URL}/reset-password?token=${token}`;

  await sendEmail({
    to: email,
    subject: 'Réinitialisez votre mot de passe — Senlis Participatif',
    html: `
      <div style="font-family: 'Public Sans', Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px;">
        <h1 style="font-family: Georgia, serif; color: #26333A; font-size: 24px;">
          Mot de passe oublié ? 🔑
        </h1>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          Cliquez sur le bouton ci-dessous pour choisir un
          nouveau mot de passe :
        </p>
        <a href="${link}" style="
          display: inline-block;
          background: #1E5F7C;
          color: #fff;
          padding: 14px 28px;
          border-radius: 12px;
          text-decoration: none;
          font-weight: 700;
          font-size: 16px;
          margin: 16px 0;
        ">Réinitialiser mon mot de passe</a>
        <p style="color: #6B6257; font-size: 14px;">
          Ce lien expire dans 1 heure. Si vous n'avez pas demandé
          de réinitialisation, ignorez cet email — votre mot de
          passe actuel reste inchangé.
        </p>
        <hr style="border: none; border-top: 1px solid #e3dcce; margin: 24px 0;" />
        <p style="color: #B9B2A4; font-size: 12px;">
          Senlis Participatif — Plateforme citoyenne indépendante
        </p>
      </div>
    `,
  });
}

/**
 * Code de connexion à 6 chiffres (double authentification admin).
 * Le code est affiché en GROS et espacé (letter-spacing) : il doit
 * être lisible d'un coup d'œil pour être retapé, contrairement aux
 * autres emails qui portent un lien cliquable.
 */
export async function sendTwoFactorCode(email, code) {
  await sendEmail({
    to: email,
    subject: `${code} — votre code de connexion Senlis Participatif`,
    html: `
      <div style="font-family: 'Public Sans', Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px;">
        <h1 style="font-family: Georgia, serif; color: #26333A; font-size: 24px;">
          Code de connexion 🔐
        </h1>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          Voici votre code à saisir pour terminer la connexion à votre compte administrateur :
        </p>
        <p style="
          font-family: 'Courier New', monospace;
          font-size: 36px;
          font-weight: 700;
          letter-spacing: 8px;
          color: #1E5F7C;
          background: #E3EEF3;
          padding: 16px 24px;
          border-radius: 12px;
          text-align: center;
          margin: 20px 0;
        ">${code}</p>
        <p style="color: #6B6257; font-size: 14px;">
          Ce code expire dans 10 minutes. Si vous n'êtes pas à l'origine de cette
          tentative de connexion, changez votre mot de passe sans attendre.
        </p>
        <hr style="border: none; border-top: 1px solid #e3dcce; margin: 24px 0;" />
        <p style="color: #B9B2A4; font-size: 12px;">
          Senlis Participatif — Plateforme citoyenne indépendante
        </p>
      </div>
    `,
  });
}

/**
 * Avertissement avant suppression d'un compte inactif (S5A-05).
 *
 * Volontairement SANS le pseudo : c'est un texte libre choisi par
 * l'utilisateur, qu'il faudrait échapper avant de l'insérer dans du
 * HTML (sinon un pseudo comme « <a href=…> » deviendrait un vrai lien
 * dans l'email). « Bonjour » suffit — moins de données, moins de risque.
 *
 * @param {string} email
 * @param {Date} deletionDate - date à partir de laquelle le compte sera supprimé
 * @param {{ final?: boolean }} [options] - final : le second email, « dernier
 *   rappel », 7 jours avant la suppression (S5R2-09)
 * @returns {Promise<boolean>} true si l'email est parti
 */
export async function sendInactivityWarning(email, deletionDate, { final = false } = {}) {
  const date = deletionDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const link = `${CLIENT_URL}/connexion`;

  // S5R2-09 : même email, deux tons. Le second (« dernier rappel ») part
  // 7 jours avant la suppression, au cas où le premier aurait été manqué.
  const subject = final
    ? `Dernier rappel : votre compte Senlis Participatif sera supprimé le ${date}`
    : 'Votre compte Senlis Participatif sera bientôt supprimé';
  const title = final ? 'Dernier rappel 🦌' : 'Toujours là ? 🦌';
  const intro = final
    ? `Nous vous avons écrit il y a quelques semaines : vous ne vous êtes pas connecté·e à
          Senlis Participatif depuis 3 ans. Sans nouvelle de votre part, votre compte sera
          <strong>supprimé à partir du ${date}</strong>.`
    : `Bonjour, vous ne vous êtes pas connecté·e à Senlis Participatif depuis bientôt 3 ans.
          Pour ne pas conserver vos données plus longtemps que nécessaire, votre compte sera
          <strong>supprimé à partir du ${date}</strong>.`;

  return sendEmail({
    to: email,
    subject,
    html: `
      <div style="font-family: 'Public Sans', Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px;">
        <h1 style="font-family: Georgia, serif; color: #26333A; font-size: 24px;">
          ${title}
        </h1>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          ${intro}
        </p>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          Pour le garder, il suffit de vous connecter une fois avant cette date :
        </p>
        <a href="${link}" style="
          display: inline-block;
          background: #1E5F7C;
          color: white;
          padding: 14px 28px;
          border-radius: 999px;
          text-decoration: none;
          font-weight: 700;
          margin: 16px 0;
        ">Me connecter</a>
        <p style="color: #6B6257; font-size: 14px;">
          Si vous ne faites rien, votre compte et vos votes seront supprimés ; vos réponses
          aux enquêtes resteront seulement sous forme de bulletins anonymes.
        </p>
        <hr style="border: none; border-top: 1px solid #e3dcce; margin: 24px 0;" />
        <p style="color: #B9B2A4; font-size: 12px;">
          Senlis Participatif — Plateforme citoyenne indépendante
        </p>
      </div>
    `,
  });
}

/**
 * Alerte au titulaire : 10 mots de passe faux en une heure (S5R-13b).
 *
 * Envoyée UNE fois par heure au plus (au 10e échec exactement), et
 * seulement pour un compte qui existe. Elle ne contient aucun lien de
 * connexion : un email d'alerte qui demande de « cliquer ici pour
 * vous connecter » ressemblerait trait pour trait à un hameçonnage.
 * La personne va d'elle-même sur le site si elle veut changer son
 * mot de passe.
 */
export async function sendLoginAlertEmail(email, { failures, minutes }) {
  return sendEmail({
    to: email,
    subject: 'Essais de connexion à votre compte — Senlis Participatif',
    html: `
      <div style="font-family: 'Public Sans', Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px;">
        <h1 style="font-family: Georgia, serif; color: #26333A; font-size: 24px;">
          Essais de connexion à votre compte 🔒
        </h1>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          Un mot de passe faux a été saisi <strong>${failures} fois</strong> en moins
          d'une heure pour votre compte. Par sécurité, la connexion à votre compte
          est suspendue pendant ${minutes} minute${minutes > 1 ? 's' : ''}.
        </p>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          <strong>C'était vous ?</strong> Attendez la fin de ce délai, ou choisissez un
          nouveau mot de passe avec « Mot de passe oublié » sur la page de connexion.
        </p>
        <p style="color: #6B6257; font-size: 16px; line-height: 1.6;">
          <strong>Ce n'était pas vous ?</strong> Votre compte n'a pas été ouvert : le
          blocage l'a protégé. Par précaution, changez votre mot de passe dans
          « Mon compte » — et s'il vous sert aussi sur d'autres sites, changez-le
          là-bas également.
        </p>
        <p style="color: #6B6257; font-size: 14px;">
          Cet email ne contient volontairement aucun lien : rendez-vous vous-même
          sur le site, depuis vos favoris ou en tapant son adresse.
        </p>
        <hr style="border: none; border-top: 1px solid #e3dcce; margin: 24px 0;" />
        <p style="color: #B9B2A4; font-size: 12px;">
          Senlis Participatif — Plateforme citoyenne indépendante
        </p>
      </div>
    `,
  });
}
