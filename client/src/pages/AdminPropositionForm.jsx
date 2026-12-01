// ══════════════════════════════════════════════════════════
// Formulaire admin — créer OU éditer une proposition
//
// Un seul composant pour les deux cas, comme beaucoup d'apps le
// font : la présence de ":slug" dans l'URL (/admin/propositions/:slug/modifier
// vs /admin/propositions/nouvelle) détermine si on est en train
// de créer ou d'éditer.
//
// Analogie : c'est le même carnet de commande, que le serveur
// prenne une NOUVELLE commande ou modifie une commande déjà
// passée — seule la présence d'un numéro de table déjà rempli
// change ce qu'il fait du formulaire une fois complété.
// ══════════════════════════════════════════════════════════

import { useState, useEffect, useMemo, useId, useRef, isValidElement, cloneElement } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api, assetUrl } from '../services/api.js';
import { STATUS_OPTIONS } from '../constants/proposalStatus.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import EditorBanner from '../components/EditorBanner/EditorBanner.jsx';
import FormSaveBar from '../components/FormSaveBar/FormSaveBar.jsx';
import TemplatePicker from '../components/TemplatePicker/TemplatePicker.jsx';
import DraftRestorePrompt from '../components/DraftRestorePrompt/DraftRestorePrompt.jsx';
import { useFormDraft } from '../hooks/useFormDraft.js';
import { PROPOSAL_TEMPLATES, hasPlaceholders } from '../constants/proposalTemplates.js';
import { usePageTitle } from '../hooks/usePageTitle.js';
import ZonePicker from '../components/ZonePicker/ZonePicker.jsx';
import LazyMapView from '../components/MapView/LazyMapView.jsx';
import { zoneFeatures } from '../constants/zones.js';
import { loadIris } from '../utils/irisData.js';

const EMPTY_FORM = {
  title: '', summary: '', content: '', status: 'DRAFT',
  lat: '', lng: '', closesAt: '',
  // On stocke le GeoJSON comme une CHAÎNE de caractères dans le state,
  // même si côté API c'est un objet JSON. Raison : un <textarea> ne sait
  // afficher/éditer que du texte — on convertit texte <-> objet aux deux
  // portes d'entrée/sortie (chargement et soumission), jamais entre les deux.
  geoJson: '',
  // S5R-10 : zone concernée — 'none' | 'city' | 'quartiers'
  zoneMode: 'none',
  zoneQuartiers: [],
};

export default function AdminPropositionForm() {
  const { slug } = useParams(); // undefined en mode création
  const isEdit = !!slug;
  // Titre de l'onglet (RGAA 8.6) — provisoire pendant le chargement
  usePageTitle(isEdit ? 'Modifier une proposition' : 'Nouvelle proposition');
  const navigate = useNavigate();
  // S5R2-11 : un compte Admin-test ne travaille que sur des brouillons
  const { user, isEditor } = useAuth();

  const [form, setForm] = useState(EMPTY_FORM);
  const [proposalId, setProposalId] = useState(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  // S5R2-12 : modèle appliqué en dernier, pour le mettre en valeur (voir
  // applyTemplate plus bas) — déclaré ici car il fait partie de la
  // sauvegarde automatique
  const [appliedTemplateId, setAppliedTemplateId] = useState(null);

  // ── S5R2-13 : sauvegarde automatique de la saisie en cours ──
  // Tout le formulaire SAUF l'image : un fichier ne se range pas dans
  // le stockage du navigateur (le bandeau de reprise le précise)
  const snapshot = useMemo(() => ({ form, appliedTemplateId }), [form, appliedTemplateId]);
  const draft = useFormDraft({
    userId: user?.id,
    scope: isEdit ? `proposal-form:${slug}` : 'proposal-form:new',
    ready: !loading,
    snapshot,
    checkOnMount: !isEdit,
  });
  const checkDraft = draft.check;

  const restoreDraft = () => {
    const data = draft.restore();
    if (!data) return;
    setForm(data.form);
    setAppliedTemplateId(data.appliedTemplateId ?? null);
  };

  // ── Image : traitée à PART du reste du formulaire ────────
  // Pourquoi ? title/summary/content/lat/lng/geoJson partent tous
  // dans le même corps JSON (POST/PATCH /proposals). L'image, elle,
  // part dans une requête SÉPARÉE (multipart), et surtout : elle a
  // besoin d'un ID de proposition qui n'existe pas encore en mode
  // création tant que le premier appel n'a pas réussi. On la garde
  // donc hors de `form`, dans son propre state.
  const [imageFile, setImageFile] = useState(null); // le File choisi, pas encore envoyé
  const [imagePreview, setImagePreview] = useState(null); // URL d'aperçu (locale OU déjà en ligne)
  // Recette du 25/11 : un fichier qui n'est pas une image (un .docx
  // renommé en .png…) est signalé DÈS LE CHOIX, sous le champ. Avant,
  // l'API le refusait seulement à l'enregistrement — quand le reste de
  // la proposition était déjà enregistré.
  const [imageError, setImageError] = useState(null);
  const imageInputRef = useRef(null);
  // Recette du 01/12 : l'admin a demandé à RETIRER l'image en ligne.
  // Rien n'est effacé tout de suite — comme le reste du formulaire,
  // ça ne part qu'au clic sur « Enregistrer » (et « Garder l'image »
  // permet de changer d'avis d'ici là).
  const [removeImage, setRemoveImage] = useState(false);
  const onlineImageRef = useRef(null); // l'image déjà en ligne, à réafficher si le nouveau fichier est refusé

  // ── En mode édition, charger la proposition existante ────
  useEffect(() => {
    if (!isEdit) return;

    api.get(`/proposals/${slug}`)
      .then((data) => {
        const p = data.proposal;
        setProposalId(p.id);
        setForm({
          title: p.title,
          summary: p.summary,
          content: p.content,
          status: p.status,
          lat: p.lat ?? '',
          lng: p.lng ?? '',
          // <input type="date"> attend "AAAA-MM-JJ" — la réponse API
          // renvoie une date ISO complète ("2026-08-01T00:00:00.000Z"),
          // on ne garde que les 10 premiers caractères.
          closesAt: p.closesAt ? p.closesAt.slice(0, 10) : '',
          // p.geoJson arrive de l'API comme un vrai objet JS (Prisma désérialise
          // la colonne Json automatiquement). On le re-transforme en texte
          // indenté pour que l'admin puisse le relire/modifier dans le textarea.
          geoJson: p.geoJson ? JSON.stringify(p.geoJson, null, 2) : '',
          zoneMode: p.zoneWholeCity ? 'city' : (p.zoneQuartiers?.length ? 'quartiers' : 'none'),
          zoneQuartiers: p.zoneQuartiers ?? [],
        });
        // p.imagePath est déjà un chemin exploitable tel quel par un
        // <img src="..."> (voir le proxy Vite /uploads) — pas de
        // conversion nécessaire, contrairement au geoJson.
        if (p.imagePath) {
          onlineImageRef.current = assetUrl(p.imagePath);
          setImagePreview(onlineImageRef.current);
        }
      })
      .then(() => checkDraft()) // S5R2-13 : des modifications non enregistrées ?
      .catch((err) => setError(err.message || 'Impossible de charger cette proposition'))
      .finally(() => setLoading(false));
  }, [slug, isEdit, checkDraft]);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
    setError(null);
  };

  // ── S5R2-12 : partir d'un modèle (création uniquement) ───
  // appliedTemplateId (déclaré en haut) : modèle appliqué en dernier

  const applyTemplate = (template) => {
    // Texte « à soi » = différent de ce que le modèle précédent avait
    // mis. Changer de modèle sans avoir rien écrit ne demande donc pas
    // de confirmation ; écraser SA propre saisie, si.
    const previous = PROPOSAL_TEMPLATES.find((t) => t.id === appliedTemplateId);
    const fromPrevious = { title: previous?.title ?? '', summary: previous?.summaryText ?? '', content: previous?.content ?? '' };
    const hasOwnText = ['title', 'summary', 'content']
      .some((field) => form[field].trim() && form[field] !== fromPrevious[field]);
    if (hasOwnText && !window.confirm("Remplacer le titre, l'accroche et l'argumentaire déjà saisis par ceux du modèle ?")) return;

    setAppliedTemplateId(template.id);
    setForm((prev) => ({ ...prev, title: template.title, summary: template.summaryText, content: template.content }));
    setError(null);
  };

  // ── Import d'un fichier .geojson ─────────────────────────
  // Analogie : c'est un copier-coller automatique. On ne fait AUCUNE
  // validation ici — le fichier atterrit tel quel dans le textarea,
  // exactement comme si l'admin l'avait collé à la main. Un seul
  // chemin de validation (dans handleSubmit) au lieu de deux à
  // maintenir en parallèle.
  const handleGeoJsonFile = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      setForm((prev) => ({ ...prev, geoJson: event.target.result }));
      setError(null);
    };
    reader.readAsText(file);

    // On vide l'input file : sans ça, réimporter EXACTEMENT le même
    // fichier une seconde fois (par ex. après l'avoir corrigé puis
    // reconverti sous le même nom) ne redéclencherait pas onChange,
    // car la valeur de l'input n'aurait pas changé de son point de vue.
    e.target.value = '';
  };

  // ── Sélection d'une image ────────────────────────────────
  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setImageError(null);

    // Même limite que l'API (5 Mo) : inutile d'envoyer pour se faire refuser
    if (file.size > 5 * 1024 * 1024) {
      rejectImage('Image trop lourde : 5 Mo au maximum.');
      return;
    }

    // createObjectURL fabrique une URL locale (blob:...) qui pointe
    // directement vers le fichier choisi sur l'ordinateur de l'admin —
    // aucun aller-retour réseau pour afficher l'aperçu.
    //
    // revokeObjectURL sur l'ANCIEN aperçu avant d'en créer un nouveau :
    // sans ça, chaque changement de fichier laisserait une URL blob
    // orpheline en mémoire jusqu'à la fermeture de l'onglet — une
    // petite fuite mémoire qui s'accumule si l'admin hésite entre
    // plusieurs photos avant de valider.
    if (imagePreview && imagePreview.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreview);
    }

    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    setError(null);
  };

  // Le fichier choisi est refusé : on l'oublie, on vide le champ (sinon
  // il repartirait à l'enregistrement) et on réaffiche l'image en ligne.
  function rejectImage(message) {
    if (imagePreview && imagePreview.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    // Si l'admin avait demandé à retirer l'image en ligne, on ne la
    // fait pas réapparaître pour autant.
    setImagePreview(removeImage ? null : onlineImageRef.current);
    setImageError(message);
    if (imageInputRef.current) imageInputRef.current.value = '';
  }

  // Le navigateur n'arrive pas à afficher l'aperçu : ce n'est pas une
  // image, quel que soit le nom du fichier. (Seulement pour un fichier
  // choisi — blob: —, pas pour l'image déjà en ligne.)
  const handlePreviewError = () => {
    if (imagePreview?.startsWith('blob:')) {
      rejectImage('Ce fichier n\'est pas une image lisible (JPEG, PNG ou WebP attendu). Choisissez-en un autre.');
    }
  };

  // ── Retirer l'image (recette du 01/12) ───────────────────
  // Deux cas, comme quand on décroche un tableau :
  //  - c'est un fichier juste choisi (pas encore envoyé) → on l'oublie ;
  //  - c'est l'image déjà en ligne → on la marque « à retirer », et
  //    DELETE /proposals/:id/image partira à l'enregistrement.
  const handleRemoveImage = () => {
    if (imagePreview?.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    setImagePreview(null);
    setImageError(null);
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (onlineImageRef.current) setRemoveImage(true);
  };

  // Changement d'avis avant d'enregistrer : l'image en ligne revient.
  const handleKeepImage = () => {
    setRemoveImage(false);
    setImagePreview(onlineImageRef.current);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    // ── Validation du GeoJSON AVANT tout appel réseau ────────
    // Pourquoi valider ici plutôt que de laisser l'API s'en charger ?
    // Le schéma Zod accepte `z.any()` pour geoJson (voir proposals.js :
    // la forme exacte n'est vérifiée nulle part côté serveur pour
    // l'instant). Si on n'y touche pas ici, un JSON mal formé ferait
    // planter silencieusement l'affichage de la carte bien plus tard,
    // au moment où PropositionDetail.jsx essaierait de l'afficher —
    // un peu comme découvrir un ingrédient périmé une fois le plat
    // servi, plutôt qu'en le sortant du frigo.
    let geoJsonValue;
    if (form.geoJson.trim() !== '') {
      try {
        geoJsonValue = JSON.parse(form.geoJson);
      } catch {
        setError('Le GeoJSON n\'est pas un JSON valide (vérifie les guillemets, virgules et accolades).');
        return;
      }
      if (typeof geoJsonValue !== 'object' || geoJsonValue === null || !geoJsonValue.type) {
        setError('Le GeoJSON doit être un objet avec un champ "type" (ex : "Feature", "FeatureCollection", "Polygon").');
        return;
      }
    }

    if (form.zoneMode === 'quartiers' && form.zoneQuartiers.length === 0) {
      setError('Cochez au moins un quartier, ou choisissez « toute la ville ».');
      return;
    }

    // S5R2-12 : un « [lieu] » oublié d'un modèle se verrait en ligne.
    // Confirmation plutôt que blocage : des crochets peuvent être voulus.
    if (hasPlaceholders(form.title, form.summary, form.content)
      && !window.confirm('Il reste des passages entre [crochets] à compléter. Enregistrer quand même ?')) {
      return;
    }

    setSaving(true);

    // Un champ vide ("") n'est jamais envoyé comme chaîne vide. À la
    // CRÉATION il est absent (undefined) ; en MODIFICATION (S5R-10), un
    // champ avancé vidé vaut null = « effacer » — sans quoi un point ou
    // un tracé déjà saisi ne pouvait plus jamais être retiré.
    const empty = isEdit ? null : undefined;
    const payload = {
      title: form.title.trim(),
      summary: form.summary.trim(),
      content: form.content.trim(),
      status: form.status,
      lat: form.lat === '' ? empty : Number(form.lat),
      lng: form.lng === '' ? empty : Number(form.lng),
      geoJson: geoJsonValue ?? empty,
      zoneWholeCity: form.zoneMode === 'city',
      zoneQuartiers: form.zoneMode === 'quartiers' ? form.zoneQuartiers : [],
      closesAt: form.closesAt === '' ? undefined : form.closesAt,
    };

    try {
      let saved;
      if (isEdit) {
        const data = await api.patch(`/proposals/${proposalId}`, payload);
        saved = data.proposal;
      } else {
        const data = await api.post('/proposals', payload);
        saved = data.proposal;
      }

      // L'image part APRÈS coup, une fois qu'on connaît à coup sûr
      // l'id de la proposition (en création, il n'existait pas avant
      // cette ligne). Si cet appel échoue, la proposition elle-même
      // est déjà enregistrée — seule l'image manque, ce qui est un
      // état récupérable (l'admin peut réessayer juste l'image en
      // rouvrant le formulaire d'édition).
      if (imageFile) {
        // Un nouveau fichier REMPLACE l'ancien (l'API efface l'ancien
        // fichier elle-même) : pas besoin de le retirer avant.
        await api.uploadProposalImage(saved.id, imageFile);
      } else if (removeImage) {
        await api.delete(`/proposals/${saved.id}/image`);
      }

      draft.clear(); // S5R2-13 : enregistrée pour de bon, le brouillon ne sert plus
      navigate('/admin/propositions');
    } catch (err) {
      // Si l'API renvoie des détails de validation (Zod), on affiche
      // la première erreur de champ — même convention que Inscription.jsx.
      if (err.details) {
        setError(Object.values(err.details)[0]);
      } else {
        setError(err.message || 'Une erreur est survenue');
      }
    } finally {
      setSaving(false);
    }
  };

  // ── Aperçu de la zone (S5R-10) ──
  const [iris, setIris] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadIris().then((data) => { if (!cancelled) setIris(data); });
    return () => { cancelled = true; };
  }, []);
  const zoneShape = zoneFeatures(iris, {
    zoneWholeCity: form.zoneMode === 'city',
    zoneQuartiers: form.zoneMode === 'quartiers' ? form.zoneQuartiers : [],
  });
  // Périmètre dessiné à la main (GeoJSON) : null si vide ou illisible.
  // (ESLint 10, no-useless-assignment : le « = null » de départ ne servait
  // à rien, chaque branche affectait déjà une valeur.)
  let customShape;
  try { customShape = form.geoJson.trim() ? JSON.parse(form.geoJson) : null; } catch { customShape = null; }
  const point = form.lat !== '' && form.lng !== '' && !Number.isNaN(Number(form.lat)) && !Number.isNaN(Number(form.lng))
    ? { id: 'point', lat: Number(form.lat), lng: Number(form.lng), label: form.title || 'Point précis' }
    : null;
  const hasPreview = Boolean(zoneShape || customShape || point);

  if (loading) {
    return <div className="wrap" style={{ padding: '60px 20px' }}>Chargement…</div>;
  }

  // S5R2-13 : une saisie non enregistrée a été retrouvée → on demande
  // d'abord quoi en faire (le formulaire viendra juste après)
  if (draft.pending) {
    return (
      <div className="wrap" style={{ padding: '32px 20px 60px', maxWidth: 640 }}>
        <Link to="/admin/propositions" style={{ color: '#6B6257', fontSize: 14 }}>← Retour à la liste</Link>
        <h1 style={{ fontFamily: "'Fraunces', serif", fontSize: 28, margin: '12px 0 24px' }}>
          {isEdit ? 'Modifier la proposition' : 'Nouvelle proposition'}
        </h1>
        <DraftRestorePrompt
          savedAt={draft.pending.savedAt}
          what={isEdit ? 'les modifications de cette proposition' : 'une nouvelle proposition'}
          note="L'image n'est pas gardée : il faudra la choisir à nouveau."
          onRestore={restoreDraft}
          onDiscard={draft.discard}
        />
      </div>
    );
  }

  return (
    <div className="wrap" style={{ padding: '32px 20px 60px', maxWidth: 640 }}>
      <Link to="/admin/propositions" style={{ color: '#6B6257', fontSize: 14 }}>← Retour à la liste</Link>

      <h1 style={{ fontFamily: "'Fraunces', serif", fontSize: 28, margin: '12px 0 24px' }}>
        {isEdit ? 'Modifier la proposition' : 'Nouvelle proposition'}
      </h1>

      <EditorBanner />

      {/* Recette du 13/10 : l'erreur d'enregistrement s'affiche désormais
          dans la barre du bas, à côté du bouton (FormSaveBar) */}

      {/* S5R2-11 : une proposition déjà publiée n'est plus modifiable par
          un Admin-test — on l'explique au lieu d'un formulaire qui
          échouerait à l'enregistrement (l'API répondrait 403). */}
      {isEditor && isEdit && !loading && form.status !== 'DRAFT' ? (
        <p role="status" style={{ fontSize: 16 }}>
          Cette proposition n'est plus un brouillon : seule l'administration peut la modifier.
        </p>
      ) : (
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {/* S5R2-12 : le modèle d'abord (création uniquement) */}
        {!isEdit && (
          <TemplatePicker
            templates={PROPOSAL_TEMPLATES}
            appliedId={appliedTemplateId}
            onApply={applyTemplate}
            intro="Un exemple de titre et d'accroche, et un argumentaire en quatre rubriques. Remplacez les passages entre [crochets]."
            appliedHint="Modèle appliqué : textes ci-dessous"
            status={appliedTemplateId
              ? `Modèle « ${PROPOSAL_TEMPLATES.find((t) => t.id === appliedTemplateId)?.name} » appliqué : titre, accroche et argumentaire remplis ci-dessous.`
              : ''}
          />
        )}

        <Field label="Titre" hint="Une action concrète, en quelques mots. Ex. : « Piétonniser le centre historique le samedi ».">
          <input
            name="title" value={form.title} onChange={handleChange} required
            style={inputStyle}
          />
        </Field>

        <Field label="Accroche (résumé court, affiché sur les cartes)" hint="Une phrase : quoi, où, quand. Ex. : « Fermer le centre-ville aux voitures chaque samedi, de 10 h à 18 h. »">
          <textarea
            name="summary" value={form.summary} onChange={handleChange} required
            rows={2} style={{ ...inputStyle, resize: 'vertical' }}
          />
        </Field>

        <Field label="Argumentaire complet" hint="Le contexte, ce qui changerait, pour qui, et les questions encore ouvertes. Un saut de ligne crée un nouveau paragraphe.">
          <textarea
            name="content" value={form.content} onChange={handleChange} required
            rows={8} style={{ ...inputStyle, resize: 'vertical' }}
          />
        </Field>

        {/* Le statut ne se change vraiment "à la légère" qu'en édition —
            à la création, DRAFT par défaut est presque toujours le bon
            choix (voir authController pour la même logique de defaults
            appliquée ailleurs dans le projet). On le laisse quand même
            modifiable ici : rien n'empêche de publier dès la création. */}
        {/* S5R2-11 : pas de choix de statut pour un Admin-test — il reste
            « Brouillon », la publication est faite par l'administration */}
        {isEditor ? (
          <p style={{ fontSize: 15, margin: 0 }}>
            <strong>Statut :</strong> Brouillon <span style={{ color: '#6B6257' }}>— la publication est faite par l'administration.</span>
          </p>
        ) : (
          <Field label="Statut" hint="Brouillon : invisible des citoyens · Publiée : visible, on peut voter · Clôturée : visible, votes fermés.">
            <select name="status" value={form.status} onChange={handleChange} style={inputStyle}>
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </Field>
        )}

        {/* ── Zone concernée (S5R-10) ── */}
        <ZonePicker
          mode={form.zoneMode}
          quartiers={form.zoneQuartiers}
          onChange={({ mode, quartiers }) => setForm((f) => ({ ...f, zoneMode: mode, zoneQuartiers: quartiers }))}
        />

        {hasPreview && (
          <div>
            <p style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Aperçu sur la carte</p>
            <LazyMapView
              center={point ? [point.lat, point.lng] : undefined}
              zoom={form.zoneMode === 'city' ? 13 : 14}
              markers={point ? [point] : []}
              perimeters={[zoneShape, customShape].filter(Boolean)}
              height={260}
            />
          </div>
        )}

        {/* ── Réglages avancés (S5R-10) ── Recette du 30/09 : latitude,
            longitude et GeoJSON effrayaient en tête du formulaire. Ils
            restent possibles — pour ce qu'un quartier ne décrit pas (une
            rue, une place) — mais repliés. Ouverts d'office s'ils
            contiennent déjà quelque chose. */}
        <details open={Boolean(form.lat || form.lng || form.geoJson.trim())} style={{ border: '2px solid #EFEBE2', borderRadius: 12, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <summary style={{ cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
            Avancé : un point précis ou un tracé sur la carte
          </summary>
          <p style={{ fontSize: 13, color: '#6B6257', margin: '8px 0 12px', lineHeight: 1.5 }}>
            <strong>Point précis</strong> (l'adresse d'un chantier, une place) : sur{' '}
            <a href="https://www.openstreetmap.org/#map=15/49.2058/2.5847" target="_blank" rel="noopener noreferrer">
              openstreetmap.org<span className="sr-only"> (s'ouvre dans un nouvel onglet)</span>
            </a>
            , clic droit sur le lieu → « Afficher l'adresse » : les deux nombres affichés sont la latitude
            (≈ 49,2) et la longitude (≈ 2,58). Videz les deux champs pour retirer le point.
          </p>
          <div style={{ display: 'flex', gap: 14 }}>
            <Field label="Latitude (optionnel)">
              <input
                type="number" step="any" name="lat" value={form.lat} onChange={handleChange}
                placeholder="49.2058" style={inputStyle}
              />
            </Field>
            <Field label="Longitude (optionnel)">
              <input
                type="number" step="any" name="lng" value={form.lng} onChange={handleChange}
                placeholder="2.5847" style={inputStyle}
              />
            </Field>
          </div>

          <Field label="Périmètre GeoJSON (optionnel)">
            <textarea
              name="geoJson" value={form.geoJson} onChange={handleChange}
              rows={6} placeholder='{"type": "Polygon", "coordinates": [...]}'
              style={{ ...inputStyle, resize: 'vertical', fontFamily: 'monospace', fontSize: 13 }}
            />
            {/* Champ file "brut" : pas de style personnalisé, on garde le
                rendu natif du navigateur pour ce type d'input — le personnaliser
                demande de le masquer et de simuler un bouton, complexité pas
                justifiée ici pour un usage admin ponctuel. */}
            <input
              type="file" accept=".json,.geojson,application/geo+json,application/json"
              onChange={handleGeoJsonFile}
              style={{ marginTop: 8, fontSize: 13 }}
            />
            <p style={{ fontSize: 12, color: '#6B6257', margin: '4px 0 0' }}>
              Colle un objet GeoJSON (Feature, FeatureCollection ou géométrie brute)
              ou importe un fichier .geojson/.json — même format que la couche IRIS.
            </p>
          </Field>
        </details>

        <Field label="Image (optionnel)">
          {imagePreview && (
            <img
              src={imagePreview}
              alt="Aperçu"
              onError={handlePreviewError}
              style={{
                width: '100%', maxWidth: 320, borderRadius: 12,
                marginBottom: 10, display: 'block', objectFit: 'cover',
              }}
            />
          )}
          <input
            type="file" accept="image/jpeg,image/png,image/webp"
            ref={imageInputRef}
            onChange={handleImageChange}
            style={{ fontSize: 13 }}
          />
          <p style={{ fontSize: 12, color: '#6B6257', margin: '4px 0 0' }}>
            JPEG, PNG ou WebP, 5 Mo max — redimensionnée et compressée
            automatiquement à l'enregistrement.
          </p>
          {imageError && (
            <p role="alert" style={{ fontSize: 14, color: '#B3412E', fontWeight: 600, margin: '6px 0 0' }}>
              {imageError}
            </p>
          )}
        </Field>
        {/* Les boutons restent HORS du <label> de Field : un bouton dans
            un label en devient la cible — cliquer sur le mot « Image »
            retirerait l'image sans le vouloir. */}
        {imagePreview && (
          <button type="button" onClick={handleRemoveImage} style={smallButtonStyle}>
            Retirer l'image
          </button>
        )}
        {removeImage && !imageFile && (
          <p role="status" style={{ fontSize: 14, color: '#26333A', margin: 0 }}>
            L'image sera retirée à l'enregistrement.{' '}
            <button type="button" onClick={handleKeepImage} style={smallButtonStyle}>
              Garder l'image
            </button>
          </p>
        )}

        <Field label="Date de clôture des votes (optionnel)">
          <input
            type="date" name="closesAt" value={form.closesAt} onChange={handleChange}
            style={inputStyle}
          />
        </Field>

        <FormSaveBar
          saving={saving} error={error} cancelTo="/admin/propositions"
          label={isEdit ? 'Enregistrer les modifications' : 'Créer la proposition'}
        />
      </form>
      )}
    </div>
  );
}

// ── Petit composant local : un label + son champ ─────────
// S5R-10 : `hint` = aide sous le champ, reliée par aria-describedby
// (même composant que dans le constructeur d'enquête, S5R-09)
function Field({ label, hint, children }) {
  const hintId = useId();
  const field = hint && isValidElement(children) ? cloneElement(children, { 'aria-describedby': hintId }) : children;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontWeight: 600, fontSize: 14, color: '#26333A' }}>
        {label}
        {field}
      </label>
      {hint && <span id={hintId} style={{ fontSize: 13, color: '#6B6257' }}>{hint}</span>}
    </div>
  );
}

// Bouton secondaire discret (retirer / garder l'image)
const smallButtonStyle = {
  alignSelf: 'flex-start',
  padding: '8px 14px',
  borderRadius: 10,
  border: '2px solid #e3dcce',
  background: '#fff',
  color: '#26333A',
  fontSize: 14,
  fontWeight: 600,
  fontFamily: 'inherit',
  cursor: 'pointer',
  minHeight: 44, // cible tactile WCAG 2.5.5
};

const inputStyle = {
  padding: '12px 14px',
  borderRadius: 12,
  border: '2px solid #e3dcce',
  fontSize: 15,
  fontFamily: 'inherit',
  minHeight: 48, // cible tactile confortable, même règle que VoteButtons
};
