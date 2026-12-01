// ══════════════════════════════════════════════════════════
// Tests — formulaire de proposition : image refusée DÈS LE CHOIX
// (recette du 25/11 : un .docx renommé en .png n'était signalé qu'à
// l'enregistrement, quand le reste de la proposition était déjà gardé)
// + recette du 01/12 : RETIRER une image (impossible jusque-là)
// ══════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../contexts/AuthContext.jsx', () => ({
  useAuth: () => ({ isLogged: true, isAdmin: true, isEditor: false, isStaff: true, user: { role: 'ADMIN' } }),
}));
vi.mock('../services/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), uploadProposalImage: vi.fn() },
  assetUrl: (p) => p,
}));
vi.mock('../components/MapView/LazyMapView.jsx', () => ({ default: () => <div data-testid="map" /> }));
vi.mock('../utils/irisData.js', () => ({ loadIris: () => Promise.resolve(null) }));

const { default: AdminPropositionForm } = await import('./AdminPropositionForm.jsx');
const { api } = await import('../services/api.js');

// jsdom ne fabrique pas d'URL « blob: » : on la simule
beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:apercu');
  URL.revokeObjectURL = vi.fn();
});

function renderForm() {
  render(
    <MemoryRouter initialEntries={['/admin/propositions/nouvelle']}>
      <Routes><Route path="/admin/propositions/nouvelle" element={<AdminPropositionForm />} /></Routes>
    </MemoryRouter>,
  );
  return document.querySelector('input[accept^="image"]');
}

describe('Formulaire de proposition — image', () => {
  it('un fichier illisible (aperçu impossible) est signalé et retiré du champ', () => {
    const input = renderForm();
    const faux = new File(['PK… un document Word'], 'photo.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [faux] } });

    // Le navigateur échoue à afficher l'aperçu → événement « error » de l'image
    fireEvent.error(screen.getByAltText('Aperçu'));

    expect(screen.getByRole('alert')).toHaveTextContent(/n'est pas une image lisible/);
    expect(screen.queryByAltText('Aperçu')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:apercu');
  });

  it('une image de plus de 5 Mo est refusée sans aperçu', () => {
    const input = renderForm();
    const lourde = new File(['x'], 'grande.jpg', { type: 'image/jpeg' });
    Object.defineProperty(lourde, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [lourde] } });

    expect(screen.getByRole('alert')).toHaveTextContent('Image trop lourde : 5 Mo au maximum.');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('une image lisible : aperçu affiché, aucun message', () => {
    const input = renderForm();
    fireEvent.change(input, { target: { files: [new File(['…'], 'vraie.png', { type: 'image/png' })] } });
    fireEvent.load(screen.getByAltText('Aperçu'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// ── Retirer l'image (recette du 01/12) ─────────────────────
// Une proposition déjà illustrée, ouverte en modification
const PROPOSAL = {
  id: 'p1', title: 'Piétonniser la rue de Paris', summary: 'Un résumé suffisamment long',
  content: 'Un argumentaire suffisamment long pour Zod.', status: 'DRAFT',
  lat: null, lng: null, geoJson: null, closesAt: null, zoneWholeCity: false, zoneQuartiers: [],
  imagePath: '/uploads/proposals/existante.webp',
};

async function renderEdit() {
  api.get.mockResolvedValueOnce({ proposal: PROPOSAL });
  api.patch.mockResolvedValueOnce({ proposal: PROPOSAL });
  render(
    <MemoryRouter initialEntries={['/admin/propositions/pieton/modifier']}>
      <Routes>
        <Route path="/admin/propositions/:slug/modifier" element={<AdminPropositionForm />} />
        <Route path="/admin/propositions" element={<p>liste</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByAltText('Aperçu'); // l'image en ligne est affichée
}

const submit = () => fireEvent.submit(screen.getByLabelText(/^Titre/).closest('form'));

describe('Formulaire de proposition — retirer l\'image', () => {
  it('« Retirer l\'image » puis Enregistrer : DELETE /proposals/:id/image', async () => {
    await renderEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer l\'image' }));

    // Rien n'est effacé tout de suite : l'aperçu disparaît, un message prévient
    expect(screen.queryByAltText('Aperçu')).toBeNull();
    expect(screen.getByText(/L'image sera retirée à l'enregistrement\./)).toHaveAttribute('role', 'status');
    expect(api.delete).not.toHaveBeenCalled();

    submit();
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/proposals/p1/image'));
    expect(api.uploadProposalImage).not.toHaveBeenCalled();
  });

  it('« Garder l\'image » annule le retrait : rien n\'est supprimé', async () => {
    await renderEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer l\'image' }));
    fireEvent.click(screen.getByRole('button', { name: 'Garder l\'image' }));

    expect(screen.getByAltText('Aperçu')).toHaveAttribute('src', PROPOSAL.imagePath);
    submit();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('retirer puis choisir un autre fichier : on REMPLACE (envoi), sans DELETE', async () => {
    await renderEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer l\'image' }));
    const nouvelle = new File(['…'], 'nouvelle.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('input[accept^="image"]'), { target: { files: [nouvelle] } });

    expect(screen.queryByText(/sera retirée/)).toBeNull(); // le nouveau fichier remplace
    submit();
    await waitFor(() => expect(api.uploadProposalImage).toHaveBeenCalledWith('p1', nouvelle));
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('en création, « Retirer l\'image » oublie simplement le fichier choisi', () => {
    const input = renderForm();
    fireEvent.change(input, { target: { files: [new File(['…'], 'vraie.png', { type: 'image/png' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Retirer l\'image' }));

    expect(screen.queryByAltText('Aperçu')).toBeNull();
    expect(screen.queryByText(/sera retirée/)).toBeNull(); // rien en ligne : rien « à retirer »
    expect(input.value).toBe('');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:apercu');
  });
});
