/** Menu du Hub en 7 espaces (refonte du 2026-12-16, demande utilisateur : « l'accueil avec les
 * chiffres, puis tout ce qui est en ligne, tout ce qui est en physique, la finance, tout TikTok,
 * tout Meta, les mails »). L'Assistant est retiré du menu (la page /assistant reste sur le disque).
 *
 * `id` est stable et sert aux règles de rôle (layout.tsx) ; `admin: true` = lien caché aux autres
 * rôles (la page appelle de toute façon exigerAdmin) ; `aTravailler: true` = page encore à
 * améliorer — badge dans le menu et liste « Pages à travailler » sur l'accueil. */

export interface LienNav {
  href: string;
  label: string;
  icone: string;
  /** Réservé à l'admin : caché aux autres rôles dans le menu. */
  admin?: boolean;
  /** Page encore à améliorer (badge « à travailler »). */
  aTravailler?: boolean;
  /** Ce qu'il reste à faire sur la page (affiché sur l'accueil). */
  pourquoi?: string;
}

export type CouleurNav = 'indigo' | 'sky' | 'violet' | 'emerald' | 'amber' | 'pink';

export interface CategorieNav {
  /** Identifiant stable (règles de rôle), indépendant du titre affiché. */
  id: string;
  titre: string;
  icone: string;
  couleur: CouleurNav;
  liens: LienNav[];
}

export const ACCUEIL: LienNav = { href: '/', label: 'Ma journée', icone: '🏠' };
// Épinglé hors catégorie : cf. retour utilisateur du 2026-09-15 — l'équipe du local doit voir
// "Commandes Shopify" au premier coup d'œil, sans ouvrir de catégorie.
export const COMMANDES_SHOPIFY: LienNav = { href: '/commandes-shopify', label: 'Commandes Shopify', icone: '🛒' };

export const CATEGORIES: CategorieNav[] = [
  {
    id: 'en-ligne',
    titre: 'En ligne',
    icone: '🌐',
    couleur: 'sky',
    liens: [
      { href: '/statistiques-site', label: 'Statistiques site', icone: '📈' },
      { href: '/pins', label: "Pin's", icone: '📌' },
      { href: '/pins-unite', label: "Pin's à l'unité", icone: '🔗' },
      { href: '/pins-prix', label: "Prix des pin's", icone: '💶' },
      { href: '/packs', label: "Packs de pin's", icone: '🎁' },
      { href: '/pins-perso', label: "Pin's perso à imprimer", icone: '🖨️' },
      { href: '/profil-expedition', label: "Profil d'expédition", icone: '🚚' },
    ],
  },
  {
    id: 'physique',
    titre: 'Physique',
    icone: '🏪',
    couleur: 'amber',
    liens: [
      { href: '/pop-ups', label: 'Pop-ups', icone: '🏪' },
      { href: '/stock', label: 'Stock pop-up', icone: '📊' },
      { href: '/stock-cible', label: 'Stock cible', icone: '🎯' },
      {
        href: '/planning',
        label: 'Planning',
        icone: '📅',
        aTravailler: true,
        pourquoi: 'Planning proposé automatiquement à partir des dispos de l’équipe.',
      },
      { href: '/equipe', label: 'Équipe', icone: '👥', admin: true },
      { href: '/pointage', label: 'Pointage (QR codes)', icone: '⏱️', admin: true },
      { href: '/commandes', label: 'Commandes fournisseurs', icone: '📦' },
      { href: '/commandes-revendeurs', label: 'Commandes revendeurs', icone: '🤝' },
      { href: '/informations', label: 'Informations (guides)', icone: 'ℹ️', admin: true },
    ],
  },
  {
    id: 'tiktok',
    titre: 'TikTok',
    icone: '🎵',
    couleur: 'pink',
    liens: [
      { href: '/tiktok-shop', label: 'Fiches TikTok', icone: '🎵' },
      { href: '/tiktok-shop/analyse', label: 'Analyse & rentabilité', icone: '📊', admin: true },
      {
        href: '/tiktok-shop/createurs',
        label: 'Créateurs & affiliations',
        icone: '🤝',
        admin: true,
        aTravailler: true,
        pourquoi: 'Demandes d’affiliation en un bouton, puis relances par mail automatiques.',
      },
    ],
  },
  {
    id: 'meta',
    titre: 'Meta',
    icone: '📘',
    couleur: 'indigo',
    liens: [
      {
        href: '/pubs',
        label: 'Pubs',
        icone: '📣',
        admin: true,
        aTravailler: true,
        pourquoi: 'Bouton « Analyser » : quelle pub couper, laquelle pousser, quel budget.',
      },
    ],
  },
  {
    id: 'mails',
    titre: 'Mails',
    icone: '✉️',
    couleur: 'violet',
    liens: [
      {
        href: '/mails',
        label: 'Campagnes & mails auto',
        icone: '✉️',
        admin: true,
        aTravailler: true,
        pourquoi: 'Créer une campagne, choisir les clients, programmer en un clic.',
      },
    ],
  },
  {
    id: 'finance',
    titre: 'Finance',
    icone: '💰',
    couleur: 'emerald',
    liens: [
      { href: '/rentabilite', label: 'Bénéfice par jour', icone: '📈', admin: true },
      { href: '/ventes', label: 'Ventes', icone: '💰' },
      { href: '/tresorerie', label: 'Trésorerie', icone: '🏦' },
      { href: '/charges-recettes', label: 'Charges & recettes', icone: '⚖️' },
      { href: '/trou', label: 'Trou', icone: '🕳️' },
      { href: '/export-comptable', label: 'Export comptable', icone: '🧾' },
    ],
  },
  // Écrans mis de côté (produits, sabots, sabots-custom, produits-complementaires, clients, taches,
  // recommandations, assistant) : toujours sur le disque, à rajouter ici le jour où ils sont repris.
];

/** Pages marquées « à travailler », avec leur espace (pour l'accueil). */
export const PAGES_A_TRAVAILLER = CATEGORIES.flatMap((c) =>
  c.liens.filter((l) => l.aTravailler).map((l) => ({ ...l, espace: c.titre, espaceIcone: c.icone })),
);
