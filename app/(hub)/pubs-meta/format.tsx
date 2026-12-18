import { coutAchat, roas, type Stats } from '@/lib/meta-pubs';

/** Petits affichages partagés par Analyse > Pubs Meta et Tâches quotidiennes > Optimiser. */

export const eur = (n: number, decimales = 0) =>
  n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: decimales, maximumFractionDigits: decimales });

export const nombre = (n: number, decimales = 2) => n.toLocaleString('fr-FR', { maximumFractionDigits: decimales });

export const budgetTexte = (centimes: number | null) => (centimes ? `${eur(centimes / 100)}/j` : '—');

export const COULEUR_PASTILLE = {
  vert: 'bg-emerald-500',
  orange: 'bg-amber-400',
  rouge: 'bg-red-500',
  gris: 'bg-slate-300',
} as const;

export function Pastille({ couleur }: { couleur: keyof typeof COULEUR_PASTILLE }) {
  return <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${COULEUR_PASTILLE[couleur]}`} />;
}

export function StatutBadge({ effectif }: { effectif: string }) {
  if (effectif === 'ACTIVE') return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Active</span>;
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">En pause</span>;
}

/** Les cellules chiffrées d'une ligne du tableau (même ordre que ENTETES_STATS). */
export function CellulesStats({ s }: { s: Stats }) {
  const cpa = coutAchat(s);
  return (
    <>
      <td className="px-2 py-2 text-right">{eur(s.depense)}</td>
      <td className="px-2 py-2 text-right">{nombre(s.achats, 0)}</td>
      <td className="px-2 py-2 text-right">{eur(s.ca)}</td>
      <td className="px-2 py-2 text-right font-semibold">{s.depense > 0 ? nombre(roas(s)) : '—'}</td>
      <td className="px-2 py-2 text-right">{cpa ? eur(cpa, 1) : '—'}</td>
      <td className="px-2 py-2 text-right">{s.impressions ? `${nombre(s.ctr)} %` : '—'}</td>
      <td className="px-2 py-2 text-right">{s.impressions ? eur(s.cpm, 1) : '—'}</td>
      <td className="px-2 py-2 text-right">{s.frequence ? nombre(s.frequence) : '—'}</td>
    </>
  );
}

export const ENTETES_STATS = ['Dépense', 'Achats', 'CA Meta', 'ROAS', 'Coût / achat', 'CTR', 'CPM', 'Fréq.'];
