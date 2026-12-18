import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { determinerRoleHub } from '@/lib/roles';
import { espacesVisibles, liensDe, type CouleurNav } from '../../menu';

// Classes littérales (Tailwind les détecte à la compilation).
const COULEURS: Record<CouleurNav, { bandeau: string; chip: string; survol: string; bouton: string; texte: string }> = {
  indigo: {
    bandeau: 'from-indigo-600 via-indigo-500 to-violet-500',
    chip: 'from-indigo-500 to-indigo-600',
    survol: 'hover:border-indigo-200 hover:shadow-indigo-100',
    bouton: 'bg-indigo-600 group-hover:bg-indigo-700',
    texte: 'text-indigo-600',
  },
  sky: {
    bandeau: 'from-sky-600 via-sky-500 to-cyan-400',
    chip: 'from-sky-400 to-sky-600',
    survol: 'hover:border-sky-200 hover:shadow-sky-100',
    bouton: 'bg-sky-600 group-hover:bg-sky-700',
    texte: 'text-sky-600',
  },
  violet: {
    bandeau: 'from-violet-700 via-violet-600 to-fuchsia-500',
    chip: 'from-violet-500 to-violet-700',
    survol: 'hover:border-violet-200 hover:shadow-violet-100',
    bouton: 'bg-violet-600 group-hover:bg-violet-700',
    texte: 'text-violet-600',
  },
  emerald: {
    bandeau: 'from-emerald-700 via-emerald-600 to-teal-500',
    chip: 'from-emerald-500 to-emerald-700',
    survol: 'hover:border-emerald-200 hover:shadow-emerald-100',
    bouton: 'bg-emerald-600 group-hover:bg-emerald-700',
    texte: 'text-emerald-600',
  },
  amber: {
    bandeau: 'from-amber-500 via-orange-400 to-yellow-400',
    chip: 'from-amber-400 to-orange-500',
    survol: 'hover:border-amber-200 hover:shadow-amber-100',
    bouton: 'bg-amber-500 group-hover:bg-amber-600',
    texte: 'text-amber-600',
  },
  pink: {
    bandeau: 'from-pink-600 via-rose-500 to-orange-400',
    chip: 'from-pink-400 to-rose-600',
    survol: 'hover:border-pink-200 hover:shadow-pink-100',
    bouton: 'bg-pink-600 group-hover:bg-pink-700',
    texte: 'text-pink-600',
  },
  orange: {
    bandeau: 'from-orange-600 via-orange-500 to-amber-400',
    chip: 'from-orange-400 to-orange-600',
    survol: 'hover:border-orange-200 hover:shadow-orange-100',
    bouton: 'bg-orange-600 group-hover:bg-orange-700',
    texte: 'text-orange-600',
  },
  teal: {
    bandeau: 'from-teal-700 via-teal-600 to-emerald-500',
    chip: 'from-teal-500 to-teal-700',
    survol: 'hover:border-teal-200 hover:shadow-teal-100',
    bouton: 'bg-teal-600 group-hover:bg-teal-700',
    texte: 'text-teal-600',
  },
};

/** Écran d'une grande catégorie du menu (refonte 2026-12-18) : un bandeau de couleur, puis des
 * tuiles à cliquer regroupées par thème. La liste vient de menu.ts, filtrée selon le rôle (mêmes
 * règles que la sidebar). « Tâches quotidiennes » affiche des cartes d'action avec un bouton. */
export default async function EspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { role, profil } = await determinerRoleHub();
  const espace = espacesVisibles({ role, voirChiffresTousPopups: Boolean(profil?.voir_chiffres_tous_popups) }).find((e) => e.id === id);
  if (!espace) notFound();
  if (espace.lienDirect) redirect(espace.lienDirect);

  const c = COULEURS[espace.couleur];
  const nbPages = liensDe(espace).length;
  const actions = espace.id === 'taches';

  return (
    <div className="flex flex-col gap-10">
      {/* Bandeau de la catégorie */}
      <div className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${c.bandeau} px-8 py-9 text-white shadow-lg`}>
        <div className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -bottom-20 right-40 h-48 w-48 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute right-10 top-1/2 -translate-y-1/2 select-none text-[110px] leading-none opacity-20">
          {espace.icone}
        </div>
        <div className="relative flex items-center gap-5">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white/20 text-3xl shadow-inner ring-1 ring-white/30 backdrop-blur">
            {espace.icone}
          </span>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{espace.titre}</h1>
            <p className="mt-1 text-sm text-white/85">{espace.description}</p>
          </div>
        </div>
        <p className="relative mt-6 inline-flex rounded-full bg-white/15 px-3 py-1 text-xs font-semibold ring-1 ring-white/25">
          {nbPages} {actions ? (nbPages > 1 ? 'actions' : 'action') : nbPages > 1 ? 'pages' : 'page'}
        </p>
      </div>

      {espace.groupes.map((g) => (
        <section key={g.titre}>
          <div className="mb-4 flex items-center gap-3">
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">{g.titre}</h2>
            <div className="h-px flex-1 bg-slate-200" />
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {g.liens.map((l) =>
              actions ? (
                <Link
                  key={l.href}
                  href={l.href}
                  className={`group flex flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-xl ${c.survol}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className={`flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br ${c.chip} text-2xl shadow-md`}>
                      {l.icone}
                    </span>
                    {l.aTravailler && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                        bientôt en 1 clic
                      </span>
                    )}
                  </div>
                  <p className="mt-5 text-lg font-bold text-slate-900">{l.label}</p>
                  {l.description && <p className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-500">{l.description}</p>}
                  <span className={`mt-5 inline-flex w-fit items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition ${c.bouton}`}>
                    Commencer <span className="transition group-hover:translate-x-0.5">→</span>
                  </span>
                </Link>
              ) : (
                <Link
                  key={l.href}
                  href={l.href}
                  className={`group flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-xl ${c.survol}`}
                >
                  <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${c.chip} text-xl shadow-md`}>
                    {l.icone}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-slate-900">{l.label}</p>
                      {l.aTravailler && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                          à travailler
                        </span>
                      )}
                    </div>
                    {l.description && <p className="mt-0.5 text-sm leading-snug text-slate-500">{l.description}</p>}
                  </div>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-50 text-slate-400 transition group-hover:translate-x-0.5 group-hover:bg-slate-900 group-hover:text-white">
                    →
                  </span>
                </Link>
              ),
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
