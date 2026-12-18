'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';

import { cheminCorrespond, lienEspace, liensDe, type CouleurNav, type EspaceNav } from './menu';

// Chips translucides (fond couleur/15, texte couleur clair) sur la sidebar sombre — classes
// littérales pour que Tailwind les détecte à la compilation.
const CLASSES_CHIP: Record<CouleurNav, string> = {
  indigo: 'bg-indigo-500/15 text-indigo-300',
  sky: 'bg-sky-500/15 text-sky-300',
  violet: 'bg-violet-500/15 text-violet-300',
  emerald: 'bg-emerald-500/15 text-emerald-300',
  amber: 'bg-amber-500/15 text-amber-300',
  pink: 'bg-pink-500/15 text-pink-300',
  orange: 'bg-orange-500/15 text-orange-300',
  teal: 'bg-teal-500/15 text-teal-300',
};

/** Menu à plat (refonte 2026-12-18) : une ligne par grande catégorie, qui ouvre son écran de
 * tuiles. La catégorie s'allume aussi quand on est sur une de ses pages. Quand un rôle ne voit
 * qu'une page dans une catégorie (comptable → Planning, chiffres → Ventes), la ligne mène
 * directement à cette page. */
export function SidebarNav({ accueil, espaces }: { accueil: boolean; espaces: EspaceNav[] }) {
  const pathname = usePathname();

  // Recherche : taper 2-3 lettres affiche directement les pages.
  const [recherche, setRecherche] = useState('');
  const normaliser = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = normaliser(recherche.trim());
  const trouves = q
    ? espaces
        .flatMap((e) => liensDe(e).map((l) => ({ ...l, cat: e.titre })))
        .filter((l) => normaliser(l.label).includes(q) || normaliser(l.cat).includes(q))
    : [];

  const lignes = [
    ...(accueil ? [{ id: 'accueil', titre: 'Accueil', icone: '🏠', couleur: 'indigo' as CouleurNav, href: '/', actif: pathname === '/' }] : []),
    ...espaces.map((e) => {
      const liens = liensDe(e);
      const href = liens.length === 1 ? liens[0].href : lienEspace(e);
      const actif = cheminCorrespond(lienEspace(e), pathname) || liens.some((l) => cheminCorrespond(l.href, pathname));
      return { id: e.id, titre: e.titre, icone: e.icone, couleur: e.couleur, href, actif };
    }),
  ];

  return (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
      <input
        value={recherche}
        onChange={(e) => setRecherche(e.target.value)}
        placeholder="Rechercher une page…"
        className="mb-3 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
      />
      {q ? (
        <div className="flex flex-col gap-0.5">
          {trouves.length === 0 && <p className="px-2.5 py-2 text-xs text-slate-500">Aucune page.</p>}
          {trouves.map((lien) => (
            <Link
              key={lien.href}
              href={lien.href}
              onClick={() => setRecherche('')}
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-slate-300 hover:bg-white/5 hover:text-white"
            >
              <span className="w-5 text-center">{lien.icone}</span>
              <span className="flex-1">{lien.label}</span>
              <span className="text-[10px] text-slate-500">{lien.cat}</span>
            </Link>
          ))}
        </div>
      ) : (
        lignes.map((l) => (
          <Link
            key={l.id}
            href={l.href}
            className={`flex items-center gap-3 rounded-xl px-2.5 py-2.5 text-sm font-semibold transition-colors ${
              l.actif ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-900/40' : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-base ${
                l.actif ? 'bg-white/20 text-white' : CLASSES_CHIP[l.couleur]
              }`}
            >
              {l.icone}
            </span>
            {l.titre}
          </Link>
        ))
      )}
    </nav>
  );
}
