'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { creerCampagneAction } from '../actions';

export function NouvelleCampagne({ campagnes, modeles }: { campagnes: { id: string; nom: string }[]; modeles: { cle: string; libelle: string }[] }) {
  const router = useRouter();
  const [depuis, setDepuis] = useState(campagnes[0] ? `c:${campagnes[0].id}` : '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  return (
    <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
      <span className="font-semibold text-slate-800">Nouvelle campagne à partir de</span>
      <select value={depuis} onChange={(e) => setDepuis(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2">
        <optgroup label="Campagnes">
          {campagnes.map((c) => (
            <option key={c.id} value={`c:${c.id}`}>
              {c.nom}
            </option>
          ))}
        </optgroup>
        <optgroup label="Mails automatiques">
          {modeles.map((m) => (
            <option key={m.cle} value={`m:${m.cle}`}>
              {m.libelle}
            </option>
          ))}
        </optgroup>
      </select>
      <button
        disabled={enCours || !depuis}
        onClick={() =>
          demarrer(async () => {
            try {
              const [t, v] = [depuis.slice(0, 1), depuis.slice(2)];
              const id = await creerCampagneAction(t === 'c' ? { campagne: v } : { modele: v });
              router.push(`/mails/campagnes/${id}`);
            } catch (e) {
              setErreur(e instanceof Error ? e.message : String(e));
            }
          })
        }
        className="rounded-lg bg-pink-600 px-4 py-2 font-semibold text-white hover:bg-pink-700 disabled:opacity-50"
      >
        {enCours ? 'Création…' : 'Créer'}
      </button>
      {erreur && <p className="w-full text-xs text-red-600">{erreur}</p>}
    </section>
  );
}
