import Link from 'next/link';
import { redirect } from 'next/navigation';

import { DeconnexionBouton } from '@/components/DeconnexionBouton';
import { determinerRoleHub } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { definirApercuProfil } from './profil/actions';
import { SidebarNav, type CategorieNav } from './SidebarNav';

const ACCUEIL = { href: '/', label: 'Tableau de bord', icone: '🏠' };
// Épinglé (pas dans une catégorie repliable) : cf. retour utilisateur du 2026-09-15 — "Commandes
// Shopify" était rangé dans "Logistique", qui ne s'ouvre pas automatiquement tant qu'on n'est pas
// déjà sur une de ses pages. L'équipe du local (rôle 'local', mêmes droits qu'un admin sur cette
// page) ne le voyait donc pas au premier coup d'œil comme un admin habitué à cliquer dessus —
// toujours visible en haut évite ce piège, pour tout le monde de la même façon.
const COMMANDES_SHOPIFY = { href: '/commandes-shopify', label: 'Commandes Shopify', icone: '🛒' };
// Assistant (2026-12-11, objectif « l'assistant qui fait tout ») : ce qu'il prépare attend ici ta validation.
const ASSISTANT = { href: '/assistant', label: 'Assistant — À valider', icone: '🤖' };

/** Menu en catégories par pôle d'activité (cf. discussion 2026-08-27, réorganisé le 2026-08-28 :
 * Logistique = commandes uniquement, Pop up = tout ce qui concerne les lieux de vente) plutôt qu'un
 * mur de liens. "Commercial" (Clients/Tâches/Recommandations) n'existe pas encore ici : ces écrans
 * restent mis de côté (cf. commentaire plus bas) tant qu'ils ne sont pas repris — pas de catégorie
 * vide affichée. Profil est volontairement hors catégorie (cf. rendu plus bas, à côté de
 * Déconnexion) : c'est personnel, pas un pôle d'activité. */
const CATEGORIES: CategorieNav[] = [
  // Refonte du 2026-12-11 (branche nuit) : menu regroupé par métier. `id` est stable et sert aux
  // règles de rôle ci-dessous ; `titre` n'est que l'affichage. `admin: true` = lien caché aux
  // autres rôles (la page appelle de toute façon exigerAdmin).
  {
    id: 'tiktok',
    titre: 'TikTok',
    icone: '🎵',
    couleur: 'pink',
    liens: [
      { href: '/tiktok-shop', label: 'Fiches TikTok', icone: '🎵' },
      { href: '/tiktok-shop/analyse', label: 'Analyse & rentabilité', icone: '📊', admin: true },
      { href: '/tiktok-shop/createurs', label: 'Créateurs (affiliés)', icone: '🤝', admin: true },
    ],
  },
  {
    id: 'produits',
    titre: 'Produits',
    icone: '📌',
    couleur: 'indigo',
    liens: [
      { href: '/pins', label: "Pin's", icone: '📌' },
      { href: '/pins-unite', label: "Pin's à l'unité", icone: '🔗' },
      { href: '/pins-prix', label: "Prix des pin's", icone: '💶' },
      { href: '/packs', label: "Packs de pin's", icone: '🎁' },
      { href: '/profil-expedition', label: "Profil d'expédition", icone: '🚚' },
    ],
  },
  {
    id: 'site',
    titre: 'Site & clients',
    icone: '🌐',
    couleur: 'sky',
    liens: [
      { href: '/statistiques-site', label: 'Statistiques site', icone: '📈' },
      { href: '/mails', label: 'Mails (remplace Brevo)', icone: '✉️', admin: true },
    ],
  },
  {
    id: 'logistique',
    titre: 'Logistique',
    icone: '🚚',
    couleur: 'sky',
    liens: [
      { href: '/commandes', label: 'Commandes fournisseurs', icone: '📦' },
      { href: '/commandes-revendeurs', label: 'Commandes revendeurs', icone: '🤝' },
      { href: '/pins-perso', label: "Pin's perso à imprimer", icone: '🖨️' },
    ],
  },
  {
    id: 'popup',
    titre: 'Pop up',
    icone: '🏪',
    couleur: 'amber',
    liens: [
      { href: '/pop-ups', label: 'Pop up', icone: '🏪' },
      { href: '/stock-cible', label: 'Stock cible', icone: '🎯' },
      { href: '/stock', label: 'Stock pop up', icone: '📊' },
    ],
  },
  {
    id: 'equipe',
    titre: 'Équipe',
    icone: '📅',
    couleur: 'violet',
    liens: [
      { href: '/planning', label: 'Planning', icone: '📅' },
      { href: '/equipe', label: 'Équipe', icone: '👥' },
      { href: '/export-comptable', label: 'Export comptable', icone: '🧾' },
      { href: '/pointage', label: 'Pointage (QR codes)', icone: '⏱️' },
      { href: '/informations', label: 'Informations (guides)', icone: 'ℹ️' },
    ],
  },
  {
    id: 'finance',
    titre: 'Argent',
    icone: '💰',
    couleur: 'emerald',
    liens: [
      { href: '/ventes', label: 'Ventes', icone: '💰' },
      { href: '/rentabilite', label: 'Rentabilité par jour', icone: '📈', admin: true },
      { href: '/tresorerie', label: 'Trésorerie', icone: '🏦' },
      { href: '/charges-recettes', label: 'Charges & recettes', icone: '⚖️' },
      { href: '/trou', label: 'Trou', icone: '🕳️' },
      { href: '/pubs', label: 'Pubs (Meta, Snap, TikTok)', icone: '📣', admin: true },
    ],
  },
  // "Commercial" (Clients, Tâches, Recommandations) et les autres écrans Shopify/Airtable mis de
  // côté le 2026-08-26 (Produits, Sabots, Sabots personnalisés, Produits complémentaires) restent
  // sur le disque (app/(hub)/produits, sabots, sabots-custom, produits-complementaires, clients,
  // taches, recommandations) — à rajouter ici en nouvelle catégorie le jour où ils sont repris.
];

async function compterAValider(): Promise<number> {
  try {
    const supabase = await creerClientSupabaseServeur();
    const { count } = await supabase.from('agent_taches').select('id', { count: 'exact', head: true }).eq('statut', 'a_valider');
    return count ?? 0;
  } catch {
    return 0; // jamais bloquer tout le Hub pour un compteur
  }
}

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
  const seulementPlanning = (liens: CategorieNav['liens']) => liens.filter((l) => l.href === '/planning');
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
      ? CATEGORIES.filter((c) => c.id === 'equipe').map((c) => ({ ...c, liens: seulementPlanning(c.liens) }))
      : estChiffres
        ? financeVentes
        : [
            ...sansLiensAdmin(CATEGORIES.filter((c) => c.id !== 'finance')).map((c) =>
              c.id === 'equipe' ? { ...c, liens: seulementPlanning(c.liens) } : c,
            ),
            ...(profil?.voir_chiffres_tous_popups ? financeVentes : []),
          ];
  // Pas de "Tableau de bord" ni "Commandes Shopify" pour un comptable (ni pour le rôle 'chiffres') :
  // le middleware le renverrait de toute façon ailleurs, autant ne pas afficher des liens morts.
  const epingles = estComptable || estChiffres ? [] : estAdmin ? [ACCUEIL, ASSISTANT, COMMANDES_SHOPIFY] : [ACCUEIL, COMMANDES_SHOPIFY];

  // Refonte 2026-12-11 : rappel permanent de ce que l'assistant a préparé.
  const aValider = estAdmin ? await compterAValider() : 0;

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
            {aValider > 0 && (
              <Link
                href="/assistant"
                className="flex items-center gap-2 rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-pink-700 ring-1 ring-pink-200 hover:bg-pink-100"
              >
                🤖 {aValider} à valider
              </Link>
            )}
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
