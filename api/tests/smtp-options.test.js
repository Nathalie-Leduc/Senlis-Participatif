// ══════════════════════════════════════════════════════════
// Tests — chiffrement de la liaison SMTP (S5-24)
//
// tests/setup.js remplace nodemailer par un faux (aucun email ne part) ;
// smtpOptions, elle, est une fonction pure : on la teste directement.
// ══════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { smtpOptions } from '../src/services/email.js';

const BREVO = { SMTP_HOST: 'smtp-relay.brevo.com', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p' };

describe('smtpOptions', () => {
  it('production : chiffrement OBLIGATOIRE (pas de STARTTLS = pas d\'envoi, jamais la clé en clair)', () => {
    expect(smtpOptions({ ...BREVO, NODE_ENV: 'production' })).toMatchObject({
      host: 'smtp-relay.brevo.com', port: 587, requireTLS: true,
    });
  });

  it('développement (Mailtrap) et test : réglage souple', () => {
    expect(smtpOptions({ ...BREVO, NODE_ENV: 'development' }).requireTLS).toBe(false);
    expect(smtpOptions({ ...BREVO, NODE_ENV: 'test' }).requireTLS).toBe(false);
  });

  it('port 2525 par défaut (Mailtrap)', () => {
    expect(smtpOptions({}).port).toBe(2525);
  });
});
