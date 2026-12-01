// ══════════════════════════════════════════════════════════
// Contrôleur Propositions — CRUD admin + consultation publique
//
// Deux publics bien distincts pour les mêmes données :
// - Le visiteur/citoyen ne voit QUE les propositions "sorties
//   de cuisine" (PUBLISHED ou CLOSED) — jamais un brouillon.
// - L'administratrice, via les routes 👑, peut tout créer/éditer,
//   y compris changer le statut d'une proposition (le seul moyen
//   de la faire passer de DRAFT à PUBLISHED, donc de la rendre
//   visible).
//
// Analogie : DRAFT/PENDING_REVIEW/REJECTED sont "en cuisine" —
// seule l'équipe y a accès. PUBLISHED et CLOSED sont "en salle" —
// tout le monde peut les consulter, encore chaudes (PUBLISHED,
// on peut voter) ou déjà servies (CLOSED, résultats figés).
// ══════════════════════════════════════════════════════════

import prisma from '../lib/prisma.js';
import { isStaffRole } from '../lib/roles.js';
// Prisma (namespace) : pour Prisma.DbNull — même import que lib/prisma.js (Prisma 7)
import prismaPkg from '../generated/prisma/index.js';

const { Prisma } = prismaPkg;
import { logAdminAction, AUDIT_ACTIONS } from '../services/audit.js';
import { generateUniqueSlug } from '../lib/slug.js';
import { saveProposalImage, deleteProposalImage } from '../lib/imageProcessing.js';
import { MIN_GROUP_SIZE, isTooSmall } from '../lib/privacy.js';
import { PROFILE_VALUES } from '../validators/auth.js';

// Statuts visibles sans authentification — jamais DRAFT,
// PENDING_REVIEW, REJECTED ou ARCHIVED côté public.
const VISIBLE_STATUSES = ['PUBLISHED', 'CLOSED'];

// ── Agrégat des votes — pour PLUSIEURS propositions à la fois ──
//
// Pourquoi "plusieurs" et pas "une seule" ? La liste publique affiche
// une jauge de vote sur CHAQUE carte (voir wireframe). Si on appelait
// une requête par proposition, une page de 10 cartes ferait 10 allers-
// retours vers Postgres. Ici, UNE requête groupée couvre toute la page.
//
// Analogie : plutôt que d'appeler chaque table du restaurant une par
// une pour demander l'addition, le serveur fait un seul passage et
// note tout d'un coup.
async function getVoteAggregatesForMany(proposalIds) {
  if (proposalIds.length === 0) return {};

  const rawCounts = await prisma.vote.groupBy({
    by: ['proposalId', 'value'],
    where: { proposalId: { in: proposalIds } },
    _count: true,
  });

  // On initialise à 0 pour TOUTES les propositions demandées — sinon
  // une proposition sans aucun vote n'apparaîtrait pas du tout dans
  // le résultat, et le front devrait deviner qu'"absent" veut dire 0.
  const map = {};
  for (const id of proposalIds) {
    map[id] = { POUR: 0, CONTRE: 0, NEUTRE: 0 };
  }
  for (const { proposalId, value, _count } of rawCounts) {
    map[proposalId][value] = _count;
  }
  return map;
}

// Version "une seule proposition" — un simple raccourci au-dessus de
// la version batch, pour ne pas dupliquer la logique de groupBy.
async function getVoteAggregate(proposalId) {
  const map = await getVoteAggregatesForMany([proposalId]);
  return map[proposalId];
}

// ── Règle métier partagée : le vote est-il encore ouvert ? ──
//
// Utilisée par castVote ET removeVote — on ne devrait pas pouvoir
// retirer un vote après clôture, pas plus qu'en ajouter un.
function assertVotingOpen(proposal) {
  if (!proposal) {
    const error = new Error('Proposition introuvable');
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  const closed = proposal.status !== 'PUBLISHED'
    || (proposal.closesAt && proposal.closesAt < new Date());

  if (closed) {
    const error = new Error('Les votes sont clos pour cette proposition');
    error.status = 403;
    error.code = 'VOTES_CLOSED';
    throw error;
  }
}

// Champs renvoyés dans la LISTE publique — volontairement plus
// légers que le détail (pas de "content", potentiellement long,
// ni de geoJson qui peut peser plusieurs Ko par proposition).
const LIST_SELECT = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  status: true,
  lat: true,
  lng: true,
  // S5R-10 : zone concernée (la carte « Explorer » regroupe par quartier)
  zoneWholeCity: true,
  zoneQuartiers: true,
  publishedAt: true,
  closesAt: true,
};

// ── GET /proposals/admin — liste ADMIN, tous statuts confondus ─
//
// Contrairement à list() (public), celle-ci ne filtre JAMAIS sur
// VISIBLE_STATUSES — un admin doit retrouver ses brouillons pour
// pouvoir les éditer ou les publier. C'est la "réserve du magasin",
// pas la vitrine.
export async function listAdmin(req, res, next) {
  try {
    const { page, limit, status } = req.validatedQuery;

    const where = status ? { status } : {}; // pas de filtre = tout voir

    const [items, total] = await Promise.all([
      prisma.proposal.findMany({
        where,
        select: LIST_SELECT,
        orderBy: { createdAt: 'desc' }, // les plus récemment créées d'abord, brouillons inclus
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.proposal.count({ where }),
    ]);

    res.json({
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
}

// ── GET /proposals — liste paginée, publique ────────────
export async function list(req, res, next) {
  try {
    const { page, limit, status, sort } = req.validatedQuery;

    // Si un statut précis est demandé (PUBLISHED ou CLOSED, jamais
    // autre chose — voir listProposalsQuerySchema), on filtre dessus.
    // Sinon, "toutes" veut dire "toutes celles que le public peut voir".
    const where = { status: status || { in: VISIBLE_STATUSES } };

    // Deux tris possibles : les plus récentes d'abord (par défaut),
    // ou les plus votées d'abord. Prisma sait trier directement sur
    // le NOMBRE d'éléments d'une relation (votes: { _count: ... }),
    // donc le tri se fait en base, pas en mémoire côté Node — important
    // puisque skip/take doivent porter sur le même ordre.
    const orderBy = sort === 'votes'
      ? { votes: { _count: 'desc' } }
      : { publishedAt: 'desc' };

    const [items, total] = await Promise.all([
      prisma.proposal.findMany({
        where,
        select: LIST_SELECT,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.proposal.count({ where }),
    ]);

    // Une seule requête groupée pour les votes de TOUTE la page
    // (voir getVoteAggregatesForMany plus haut).
    const votesByProposal = await getVoteAggregatesForMany(items.map((p) => p.id));
    const itemsWithVotes = items.map((p) => ({
      ...p,
      votes: votesByProposal[p.id],
    }));

    res.json({
      items: itemsWithVotes,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    next(err);
  }
}

// ── GET /proposals/:slug — détail + agrégat des votes ───
export async function getBySlug(req, res, next) {
  try {
    const { slug } = req.params;

    const proposal = await prisma.proposal.findUnique({ where: { slug } });

    // Un visiteur normal ne voit QUE PUBLISHED/CLOSED — mais un admin
    // doit pouvoir consulter (et donc éditer) un brouillon, sans quoi
    // le formulaire d'édition n'aurait aucun moyen de charger les
    // données existantes d'une proposition pas encore publiée.
    // req.user n'existe que si optionalAuth a trouvé un JWT valide
    // (voir middlewares/auth.js) — un visiteur anonyme n'a pas ce
    // passe-droit, quoi qu'il arrive.
    // S5R2-11 : l'Admin-test (EDITOR) aussi — il prépare des brouillons
    const isStaff = isStaffRole(req.user?.role);

    if (!proposal || (!VISIBLE_STATUSES.includes(proposal.status) && !isStaff)) {
      const error = new Error('Proposition introuvable');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    // groupBy compte les votes par valeur en une seule requête agrégée
    // — voir getVoteAggregate() plus haut, réutilisée par castVote/removeVote.
    const votes = await getVoteAggregate(proposal.id);

    // req.user n'existe QUE si optionalAuth a trouvé un JWT valide
    // (voir middlewares/auth.js). Un visiteur anonyme n'a pas de
    // myVote dans la réponse — le front traite "absent" comme
    // "n'a pas encore voté", ce qui est la vérité dans ce cas.
    let myVote = null;
    if (req.user) {
      const vote = await prisma.vote.findUnique({
        where: { userId_proposalId: { userId: req.user.userId, proposalId: proposal.id } },
        select: { value: true },
      });
      myVote = vote?.value || null;
    }

    res.json({ proposal, votes, myVote });
  } catch (err) {
    next(err);
  }
}

// ── POST /proposals — créer (admin) ─────────────────────
export async function create(req, res, next) {
  try {
    const {
      title, summary, content, status, lat, lng, geoJson, closesAt, zoneWholeCity, zoneQuartiers,
    } = req.body;

    const slug = await generateUniqueSlug(title, prisma.proposal);

    // Si l'admin publie directement à la création, publishedAt
    // se pose maintenant — c'est la même règle qu'à l'édition
    // (voir update()), factorisée dans resolvePublishedAt().
    const publishedAt = resolvePublishedAt(status, null);

    const proposal = await prisma.proposal.create({
      data: {
        slug,
        title,
        summary,
        content,
        status: status || 'DRAFT',
        lat,
        lng,
        geoJson,
        closesAt,
        zoneWholeCity: zoneWholeCity ?? false,
        zoneQuartiers: zoneQuartiers ?? [],
        publishedAt,
        authorId: req.user.userId,
      },
    });

    await logAdminAction({
      actorId: req.user.userId,
      action: AUDIT_ACTIONS.PROPOSAL_CREATED,
      targetType: 'Proposal',
      targetId: proposal.id,
      details: { title: proposal.title, status: proposal.status },
    });

    res.status(201).json({ proposal });
  } catch (err) {
    next(err);
  }
}

// ── PATCH /proposals/:id — éditer / changer de statut (admin) ─
export async function update(req, res, next) {
  try {
    const { id } = req.params;
    const existing = await prisma.proposal.findUnique({ where: { id } });

    if (!existing) {
      const error = new Error('Proposition introuvable');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    const publishedAt = resolvePublishedAt(req.body.status, existing.publishedAt);

    const proposal = await prisma.proposal.update({
      where: { id },
      data: {
        ...req.body,
        // S5R-10 : effacer le tracé. Un champ Json Prisma n'accepte pas
        // null tel quel (ambigu : « valeur JSON null » ou « colonne
        // vide » ?) — DbNull veut dire « colonne vide ».
        ...(req.body.geoJson === null && { geoJson: Prisma.DbNull }),
        ...(publishedAt !== undefined && { publishedAt }),
      },
    });

    // Seulement les NOMS des champs modifiés (pas leur contenu) : le
    // journal dit « le statut et le résumé ont changé », sans recopier
    // tout l'argumentaire à chaque édition.
    await logAdminAction({
      actorId: req.user.userId,
      action: AUDIT_ACTIONS.PROPOSAL_UPDATED,
      targetType: 'Proposal',
      targetId: id,
      details: {
        title: proposal.title,
        fields: Object.keys(req.body),
        ...(req.body.status && req.body.status !== existing.status && {
          status: { from: existing.status, to: req.body.status },
        }),
      },
    });

    res.json({ proposal });
  } catch (err) {
    next(err);
  }
}

// ── POST /proposals/:id/image — uploader/remplacer l'image (admin) ──
//
// Route SÉPARÉE de create()/update() plutôt que fusionnée : ces
// deux-là attendent un corps JSON (express.json()), alors qu'un
// fichier arrive en multipart/form-data — deux formats de requête
// différents ne peuvent pas partager le même point d'entrée.
export async function uploadImageHandler(req, res, next) {
  try {
    const { id } = req.params;
    const existing = await prisma.proposal.findUnique({ where: { id } });

    if (!existing) {
      const error = new Error('Proposition introuvable');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    // req.file est posé par le middleware uploadImage (Multer) —
    // absent si aucun fichier n'a été envoyé, ou si fileFilter l'a
    // rejeté (dans ce cas errorHandler aurait déjà répondu avant
    // d'arriver ici).
    if (!req.file) {
      const error = new Error('Aucun fichier reçu');
      error.status = 400;
      error.code = 'VALIDATION_ERROR';
      throw error;
    }

    const imagePath = await saveProposalImage(req.file.buffer);

    // On supprime l'ANCIENNE image seulement APRÈS avoir écrit la
    // nouvelle avec succès. Si saveProposalImage() avait échoué en
    // cours de route, la proposition aurait perdu son image sans
    // qu'aucune nouvelle ne vienne la remplacer — l'ordre inverse
    // serait pire que ne rien faire.
    if (existing.imagePath) {
      await deleteProposalImage(existing.imagePath);
    }

    const proposal = await prisma.proposal.update({
      where: { id },
      data: { imagePath },
    });

    await logAdminAction({
      actorId: req.user.userId,
      action: AUDIT_ACTIONS.PROPOSAL_IMAGE_UPLOADED,
      targetType: 'Proposal',
      targetId: id,
      details: { title: proposal.title },
    });

    res.json({ proposal });
  } catch (err) {
    next(err);
  }
}

// ── DELETE /proposals/:id/image — retirer l'image (admin) ─
// Recette du 01/12 : on pouvait ajouter ou REMPLACER une image, mais
// jamais la retirer — la proposition restait illustrée pour toujours.
//
// Analogie : décrocher un tableau du mur. On note d'abord dans
// l'inventaire (la base) que le mur est vide, PUIS on range le tableau
// à la cave (on efface le fichier). Dans l'ordre inverse, si la mise à
// jour de la base échouait, la fiche pointerait vers un fichier
// disparu : une image cassée sur le site.
export async function removeImageHandler(req, res, next) {
  try {
    const { id } = req.params;
    const existing = await prisma.proposal.findUnique({ where: { id } });

    if (!existing) {
      const error = new Error('Proposition introuvable');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    // Pas d'image : rien à faire, et ce n'est pas une erreur. Le
    // résultat voulu (« plus d'image ») est déjà atteint — on répond
    // comme si on venait de le faire (requête « idempotente » :
    // la rejouer deux fois donne le même état qu'une seule fois).
    if (!existing.imagePath) {
      res.json({ proposal: existing });
      return;
    }

    const proposal = await prisma.proposal.update({
      where: { id },
      data: { imagePath: null },
    });

    await deleteProposalImage(existing.imagePath);

    await logAdminAction({
      actorId: req.user.userId,
      action: AUDIT_ACTIONS.PROPOSAL_IMAGE_REMOVED,
      targetType: 'Proposal',
      targetId: id,
      details: { title: proposal.title },
    });

    res.json({ proposal });
  } catch (err) {
    next(err);
  }
}

// ── DELETE /proposals/:id — supprimer (admin) ───────────
export async function remove(req, res, next) {
  try {
    const { id } = req.params;

    // Prisma lève P2025 si l'id n'existe pas déjà — errorHandler
    // le renverrait en 500 (pas idéal). On vérifie donc explicitement
    // AVANT, pour renvoyer un vrai 404 informatif.
    const existing = await prisma.proposal.findUnique({ where: { id } });
    if (!existing) {
      const error = new Error('Proposition introuvable');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    await prisma.proposal.delete({ where: { id } });

    // Nettoyage APRÈS la suppression réussie en base : si delete()
    // avait échoué, on ne veut pas avoir déjà effacé un fichier
    // encore référencé par une ligne toujours existante.
    if (existing.imagePath) {
      await deleteProposalImage(existing.imagePath);
    }

    // Le titre est recopié : une fois la proposition supprimée, l'id
    // seul ne permettrait plus de savoir de laquelle il s'agissait.
    await logAdminAction({
      actorId: req.user.userId,
      action: AUDIT_ACTIONS.PROPOSAL_DELETED,
      targetType: 'Proposal',
      targetId: id,
      details: { title: existing.title },
    });

    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

// ── GET /proposals/:id/stats — résultats détaillés (admin, S5-21) ──
//
// Pendant, côté propositions, de GET /surveys/:id/stats : les votes
// POUR / CONTRE / NEUTRE, éventuellement découpés selon UN champ du
// profil des votants (?segmentBy=situation | quartier |
// travailleQuartier | travailType). But : pouvoir montrer à la
// mairie que « les résidents du centre » et « ceux qui y travaillent »
// ne votent pas forcément pareil.
//
// Analogie : le dépouillement d'un scrutin, bureau par bureau — sauf
// qu'un « bureau » de moins de 5 votants n'est jamais dépouillé à
// part (voir lib/privacy.js), sinon on saurait qui a voté quoi.
export async function getStats(req, res, next) {
  try {
    const { id } = req.params;
    const { segmentBy } = req.validatedQuery;

    const proposal = await prisma.proposal.findUnique({
      where: { id },
      select: { id: true, slug: true, title: true, status: true, publishedAt: true, closesAt: true },
    });
    if (!proposal) {
      const error = new Error('Proposition introuvable');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    const votes = await getVoteAggregate(id);
    const result = {
      proposal,
      votes,
      totalVotes: votes.POUR + votes.CONTRE + votes.NEUTRE,
    };

    if (segmentBy) {
      // Pourquoi un findMany + un comptage en JS, plutôt qu'un
      // groupBy Prisma comme pour les totaux ? groupBy ne sait
      // grouper que sur les colonnes de la table interrogée (Vote),
      // pas sur une colonne d'une table liée (User.situation…). À
      // l'échelle d'une ville (quelques centaines de votes par
      // proposition), charger une ligne légère par vote reste
      // négligeable — et on ne sélectionne QUE le champ utile.
      const rows = await prisma.vote.findMany({
        where: { proposalId: id },
        select: { value: true, user: { select: { [segmentBy]: true } } },
      });

      // Une case par valeur possible du champ, + une case « null »
      // (profil non renseigné, ou non concerné — ex. quartier vide
      // pour un résident du centre) : ainsi les groupes vides
      // apparaissent aussi, et la somme des segments = le total.
      const buckets = new Map(
        [...PROFILE_VALUES[segmentBy], null].map((value) => [value, { POUR: 0, CONTRE: 0, NEUTRE: 0 }]),
      );
      for (const row of rows) {
        const key = row.user?.[segmentBy] ?? null;
        buckets.get(key)[row.value] += 1;
      }

      result.segmentedBy = {
        dimension: segmentBy,
        minGroupSize: MIN_GROUP_SIZE,
        segments: [...buckets.entries()].map(([value, counts]) => {
          const total = counts.POUR + counts.CONTRE + counts.NEUTRE;
          if (isTooSmall(total)) {
            // Ni le nombre exact, ni la répartition : seulement
            // « ce groupe existe et compte moins de 5 votants ».
            return { value, masked: true, totalVotes: null, votes: null };
          }
          return { value, masked: false, totalVotes: total, votes: counts };
        }),
      };
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
}

// ── PUT /proposals/:id/vote — voter ou changer d'avis (upsert) ─
export async function castVote(req, res, next) {
  try {
    const { id: proposalId } = req.params;
    const { value } = req.body;
    const userId = req.user.userId;

    // S5R2-11 : l'équipe (ADMIN, Admin-test) ne vote pas — son vote
    // fausserait les résultats d'une consultation dont elle est
    // l'organisatrice. Retirer un ancien vote reste possible (removeVote).
    if (isStaffRole(req.user.role)) {
      const error = new Error("Un compte d'administration ne vote pas : les votes sont réservés aux citoyen·nes");
      error.status = 403;
      error.code = 'STAFF_CANNOT_VOTE';
      throw error;
    }

    const proposal = await prisma.proposal.findUnique({ where: { id: proposalId } });
    assertVotingOpen(proposal); // lève 404 ou 403 VOTES_CLOSED si besoin

    // upsert = "crée si ça n'existe pas, sinon met à jour" — c'est
    // ce qui permet à un citoyen de changer d'avis (POUR → CONTRE)
    // en un seul appel, sans jamais dupliquer de ligne. La contrainte
    // @@unique([userId, proposalId]) du schéma garantit qu'aucun
    // appel concurrent (double clic, deux onglets) ne peut créer
    // deux votes pour la même personne — PostgreSQL, pas le JS.
    //
    // Le nom "userId_proposalId" est celui que Prisma génère
    // automatiquement pour la clé composée déclarée dans schema.prisma
    // via @@unique([userId, proposalId]) — dans cet ordre précis.
    await prisma.vote.upsert({
      where: { userId_proposalId: { userId, proposalId } },
      create: { userId, proposalId, value },
      update: { value },
    });

    const votes = await getVoteAggregate(proposalId);
    res.json({ votes });
  } catch (err) {
    next(err);
  }
}

// ── DELETE /proposals/:id/vote — retirer son vote ───────
export async function removeVote(req, res, next) {
  try {
    const { id: proposalId } = req.params;
    const userId = req.user.userId;

    const proposal = await prisma.proposal.findUnique({ where: { id: proposalId } });
    assertVotingOpen(proposal);

    const existing = await prisma.vote.findUnique({
      where: { userId_proposalId: { userId, proposalId } },
    });

    if (!existing) {
      const error = new Error('Aucun vote à retirer sur cette proposition');
      error.status = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    await prisma.vote.delete({ where: { userId_proposalId: { userId, proposalId } } });

    const votes = await getVoteAggregate(proposalId);
    res.json({ votes });
  } catch (err) {
    next(err);
  }
}

// ── Règle métier partagée : quand fixer publishedAt ? ───
//
// La première fois qu'une proposition passe au statut PUBLISHED,
// on fige la date. Si elle est déjà PUBLISHED (ou l'a déjà été),
// on ne touche plus à cette date — republier ne doit pas effacer
// "depuis quand" le public en discute.
//
// @param {string|undefined} newStatus - le statut envoyé dans la requête (peut être absent)
// @param {Date|null} currentPublishedAt - la valeur déjà en BDD
// @returns {Date|undefined} une nouvelle date à écrire, ou undefined = "ne pas toucher au champ"
function resolvePublishedAt(newStatus, currentPublishedAt) {
  if (newStatus === 'PUBLISHED' && !currentPublishedAt) {
    return new Date();
  }
  return undefined;
}
