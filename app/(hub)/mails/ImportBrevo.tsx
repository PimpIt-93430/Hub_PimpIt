'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { copierModelesBrevoAction, importerBrevoAction } from './actions';

/** Bouton « Importer depuis Brevo » (2026-12-18) : copie les contacts Brevo dans le Hub par
 * paquets de 1 000, sans envoyer aucun mail. Peut être relancé : il met les contacts à jour. */
export function ImportBrevo({ configure, dejaImportes, modelesCopies }: { configure: boolean; dejaImportes: number; modelesCopies: number }) {
  const router = useRouter();
  const [etat, setEtat] = useState<{ fait: number; total: number; autorises: number; bloques: number } | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [copie, setCopie] = useState<string | null>(null);

  const copier = async () => {
    setEnCours(true);
    setErreur(null);
    try {
      const b = await copierModelesBrevoAction();
      setCopie(`✅ ${b.modeles} mails et ${b.campagnes} campagnes copiés${b.dejaLa ? ` (${b.dejaLa} déjà là)` : ''}`);
      router.refresh();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnCours(false);
    }
  };

  const lancer = async () => {
    setEnCours(true);
    setErreur(null);
    let offset = 0;
    const cumul = { fait: 0, total: 0, autorises: 0, bloques: 0 };
    try {
      for (let i = 0; i < 200; i++) {
        const r = await importerBrevoAction(offset);
        cumul.fait = Math.min(r.offset, r.total);
        cumul.total = r.total;
        cumul.autorises += r.autorises;
        cumul.bloques += r.bloques;
        setEtat({ ...cumul });
        if (r.termine) break;
        offset = r.offset;
      }
      router.refresh();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnCours(false);
    }
  };

  return (
    <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-800">Contacts Brevo</p>
          <p className="text-xs text-slate-500">
            {configure
              ? `Copie tous les contacts Brevo dans le Hub, sans envoyer de mail. Les contacts bloqués chez Brevo sont copiés comme désinscrits.${dejaImportes ? ` Déjà repris : ${dejaImportes.toLocaleString('fr-FR')}.` : ''}`
              : 'Ajoute BREVO_API_KEY sur Railway pour reprendre les contacts.'}
          </p>
        </div>
        <div className="flex gap-2">
        <button
          disabled={!configure || enCours}
          onClick={copier}
          className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {modelesCopies ? 'Mails Brevo copiés ✓' : 'Copier les mails Brevo'}
        </button>
        <button
          disabled={!configure || enCours}
          onClick={lancer}
          className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {enCours ? 'En cours…' : dejaImportes ? 'Mettre à jour les contacts' : 'Importer les contacts'}
        </button>
        </div>
      </div>
      {copie && <p className="mt-2 text-xs text-slate-600">{copie}</p>}
      {etat && (
        <p className="mt-2 text-xs text-slate-600">
          {etat.fait.toLocaleString('fr-FR')} / {etat.total.toLocaleString('fr-FR')} contacts lus · {etat.autorises.toLocaleString('fr-FR')} autorisés ·{' '}
          {etat.bloques.toLocaleString('fr-FR')} bloqués
          {!enCours && !erreur ? ' · ✅ terminé' : ''}
        </p>
      )}
      {erreur && <p className="mt-2 text-xs text-red-600">{erreur}</p>}
    </section>
  );
}
