import Link from 'next/link';
import { redirect } from 'next/navigation';

import { DeconnexionBouton } from '@/components/DeconnexionBouton';
import { determinerRoleHub } from '@/lib/roles';
import { definirApercuProfil } from './profil/actions';
import { ACCUEIL, CATEGORIES, COMMANDES_SHOPIFY, type CategorieNav } from './menu';
import { SidebarNav } from './SidebarNav';

/** Le Hub s'ouvre à trois rôles — cf. discussion 2026-08-29 : l'admin (accès complet), "local"
 * (l'équipe qui travaille au local, cf. determinerRoleHub) qui voit tout SAUF Finance, Export
 * comptable et Équipe (salaires/infos RH nominatives — cf. exigerAdmin, appelé en plus sur ces 3
 * pages : cacher le lien ici ne suffit pas, il faut aussi bloquer l'accès direct par URL), et
 * "comptable" (cf. migration 0092, retour utilisateur du 2026-09-04) qui ne voit que Planning, en
 * lecture seule (bloqué en plus côté middleware et actions serveur, cf. leurs en-têtes). Un
 * compte "inconnu" (connecté mais sans rôle Hub) est renvoyé vers /local, pas vers une page
 * d'erreur — il a un compte valide, juste pas encore de rôle attribué ici. */
export default async function HubLayout({ children }: { children: React.ReactNode }) {
  const { role, profil, enApercu } = await determinerRoleHub();
  if (role === 'inconnu') redirect('/local');

  const estAdmin = role === 'admin';
  const estComptable = role === 'comptable';
  const estChiffres = role === 'chiffres';
  const seulementPlanning = (cats: CategorieNav[]) =>
    cats.map((c) => ({ ...c, liens: c.liens.filter((l) => l.href === '/planning') })).filter((c) => c.liens.length);
  // Droit "voir les chiffres de tous les pop-ups" (migration 0128) : Finance réduit à Ventes.
  const financeVentes = CATEGORIES.filter((c) => c.id === 'finance').map((c) => ({
    ...c,
    liens: c.liens.filter((l) => l.href === '/ventes'),
  }));
  const sansLiensAdmin = (cats: CategorieNav[]) =>
    cats.map((c) => ({ ...c, liens: c.liens.filter((l) => !l.admin) })).filter((c) => c.liens.length);
  const categories = estAdmin
    ? CATEGORIES
    : estComptable
      ? seulementPlanning(CATEGORIES)
      : estChiffres
        ? financeVentes
        : [
            ...sansLiensAdmin(CATEGORIES.filter((c) => c.id !== 'finance')),
            ...(profil?.voir_chiffres_tous_popups ? financeVentes : []),
          ];
  // Pas de "Tableau de bord" ni "Commandes Shopify" pour un comptable (ni pour le rôle 'chiffres') :
  // le middleware le renverrait de toute façon ailleurs, autant ne pas afficher des liens morts.
  const epingles = estComptable || estChiffres ? [] : [ACCUEIL, COMMANDES_SHOPIFY];

  const nomAffiche = profil?.nom_complet ?? profil?.email ?? '';
  const initiale = (profil?.nom_complet || profil?.email || '?').slice(0, 1).toUpperCase();
  const couleurAvatar = profil?.couleur ?? '#4F46E5';

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      {enApercu && (
        <div className="flex items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs font-semibold text-amber-800">
          Tu vois le Hub comme {nomAffiche} le verrait
          <form action={definirApercuProfil.bind(null, null)}>
            <button type="submit" className="underline">
              Revenir à mon compte
            </button>
          </form>
        </div>
      )}
      <div className="flex flex-1">
        {/* Sidebar sombre — cf. référence visuelle 2026-08-27 (fintech dashboard). Masquée à
            l'impression (print:hidden) : personne ne veut le menu dans un PDF exporté depuis une
            page du Hub, cf. Export comptable (2026-08-28). */}
        <aside className="flex w-64 shrink-0 flex-col bg-[#15141F] px-4 py-6 print:hidden">
          <div className="mb-8 flex items-center gap-2.5 px-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-base shadow-sm">
              📌
            </div>
            <p className="text-base font-bold leading-tight text-white">Pimp It Hub</p>
          </div>

          <SidebarNav epingles={epingles} categories={categories} />

          <div className="mt-2 border-t border-white/10 pt-2">
            <Link
              href="/profil"
              className="flex items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm font-semibold text-slate-300 hover:bg-white/5 hover:text-white"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-sm">👤</span>
              Profil
            </Link>
            <DeconnexionBouton variant="dark" />
          </div>
        </aside>

        <div className="flex flex-1 flex-col">
          {/* Barre du haut — recherche à venir une fois qu'il y aura quelque chose de pertinent à
              chercher (cf. discussion 2026-08-27) : pour l'instant juste le raccourci profil, pas
              de contrôle qui ferait semblant de marcher. */}
          <header className="flex h-16 shrink-0 items-center justify-end gap-3 border-b border-slate-200 bg-white px-8 print:hidden">
            <Link href="/profil" className="flex items-center gap-2.5 rounded-xl py-1.5 pl-1.5 pr-3 hover:bg-slate-50">
              <span
                className="flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold text-white"
                style={{ backgroundColor: couleurAvatar }}
              >
                {initiale}
              </span>
              <span className="text-sm font-semibold text-slate-700">{nomAffiche}</span>
            </Link>
          </header>

          <main className="flex-1 px-8 py-8 print:p-0">
            <div className="mx-auto max-w-[1800px] print:max-w-none">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
