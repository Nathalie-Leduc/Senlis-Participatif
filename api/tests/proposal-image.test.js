// ══════════════════════════════════════════════════════════
// Tests — image d'une proposition : envoi, remplacement, RETRAIT
//
// Recette du 01/12 : « l'ajout d'image et le remplacement fonctionnent
// très bien. Par contre, il n'est pas possible de supprimer une
// image ». La route DELETE /proposals/:id/image n'existait pas.
//
// On fabrique de VRAIES petites images avec Sharp (pas un faux
// buffer) : l'API les décode, sinon elle répond 400 INVALID_IMAGE.
// ══════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { existsSync } from 'node:fs';
import path from 'node:path';
import app from '../src/app.js';
import prisma from '../src/lib/prisma.js';
import { makeAdminUser, makeEditorUser, seedProposal } from './helpers.js';

const PROPOSALS = '/api/v1/proposals';
const as = (token) => ({ Authorization: `Bearer ${token}` });

// Un carré de 8 × 8 pixels d'une couleur unie, au format PNG
function tinyPng(color = { r: 200, g: 80, b: 40 }) {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer();
}

// imagePath stocké en base (« /uploads/proposals/xxx.webp ») → fichier
// sur le disque (les tests tournent depuis api/, comme l'API).
const fileOnDisk = (imagePath) => path.join(process.cwd(), imagePath);

async function uploadImage(id, token) {
  return request(app)
    .post(`${PROPOSALS}/${id}/image`)
    .set(as(token))
    .attach('image', await tinyPng(), { filename: 'photo.png', contentType: 'image/png' });
}

describe('DELETE /proposals/:id/image — retirer l\'image', () => {
  it('retire l\'image : imagePath vide en base, fichier effacé, action journalisée', async () => {
    const proposal = await seedProposal();
    const { token } = await makeAdminUser();

    const sent = await uploadImage(proposal.id, token);
    expect(sent.status).toBe(200);
    const { imagePath } = sent.body.proposal;
    expect(existsSync(fileOnDisk(imagePath))).toBe(true);

    const res = await request(app).delete(`${PROPOSALS}/${proposal.id}/image`).set(as(token));

    expect(res.status).toBe(200);
    expect(res.body.proposal.imagePath).toBeNull();
    expect((await prisma.proposal.findUnique({ where: { id: proposal.id } })).imagePath).toBeNull();
    expect(existsSync(fileOnDisk(imagePath))).toBe(false); // pas de fichier orphelin dans le bucket

    const logs = await prisma.adminAuditLog.findMany({ where: { action: 'PROPOSAL_IMAGE_REMOVED' } });
    expect(logs).toHaveLength(1);
    expect(logs[0].targetId).toBe(proposal.id);
  });

  it('sans image : 200 et rien ne change (on peut rejouer la requête)', async () => {
    const proposal = await seedProposal();
    const { token } = await makeAdminUser();

    const res = await request(app).delete(`${PROPOSALS}/${proposal.id}/image`).set(as(token));

    expect(res.status).toBe(200);
    expect(res.body.proposal.imagePath).toBeNull();
    // Rien n'a été fait : rien à journaliser
    expect(await prisma.adminAuditLog.count({ where: { action: 'PROPOSAL_IMAGE_REMOVED' } })).toBe(0);
  });

  it('404 pour une proposition inconnue', async () => {
    const { token } = await makeAdminUser();
    const res = await request(app)
      .delete(`${PROPOSALS}/00000000-0000-4000-8000-000000000000/image`)
      .set(as(token));

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('401 sans connexion', async () => {
    const proposal = await seedProposal();
    const res = await request(app).delete(`${PROPOSALS}/${proposal.id}/image`);
    expect(res.status).toBe(401);
  });

  it('un éditeur ne retire pas l\'image d\'une proposition publiée (403 DRAFTS_ONLY)', async () => {
    const proposal = await seedProposal(); // seedProposal = publiée
    const admin = await makeAdminUser();
    await uploadImage(proposal.id, admin.token);
    const { token } = await makeEditorUser();

    const res = await request(app).delete(`${PROPOSALS}/${proposal.id}/image`).set(as(token));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DRAFTS_ONLY');
    expect((await prisma.proposal.findUnique({ where: { id: proposal.id } })).imagePath).not.toBeNull();
  });
});
