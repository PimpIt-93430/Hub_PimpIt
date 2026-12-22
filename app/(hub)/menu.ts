/** Menu du Hub en 8 grandes catégories (refonte du 2026-12-18, demande utilisateur : « des grandes
 * catégories sur le côté, pas des catégories et des sous-catégories, des grandes catégories qui
 * arrivent sur un écran avec des trucs à cliquer » — Accueil, Organisation, Finance, Commandes
 * Shopify, Produits, Logistique, Analyse, Tâches quotidiennes).
 *
 * Chaque catégorie (sauf Accueil) ouvre l'écran /espace/<id> : des tuiles regroupées par thème.
 * `admin: true` = tuile cachée aux autres rôles (la page appelle de toute façon exigerAdmin) ;
 * `aTravailler: true` = page encore à améliorer — badge sur la tuile et liste « Pages à
 * travailler » sur l'accueil. */

export interface LienNav {
  href: string;
  label: string;
  icone: string;
  /** Une phrase sous le titre de la tuile. */
  description?: string;
  /** Réservé à l'admin : caché aux autres rôles. */
  admin?: boolean;
  /** Page encore à améliorer (badge « à travailler »). */
  aTravailler?: boolean;
  /** Ce qu'il reste à faire sur la page (affiché sur l'accueil). */
  pourquoi?: string;
}

export type CouleurNav = 'indigo' | 'sky' | 'violet' | 'emerald' | 'amber' | 'pink' | 'orange' | 'teal';

export interface GroupeNav {
  titre: string;
  liens: LienNav[];
}

export interface EspaceNav {
  /** Identifiant stable : URL /espace/<id> et règles de rôle. */
  id: string;
  titre: string;
  icone: string;
  couleur: CouleurNav;
  /** Sous-titre de l'écran de la catégorie. */
  description: string;
  /** Si présent, la ligne du menu ouvre directement cette page (pas d'écran de tuiles). */
  lienDirect?: string;
  groupes: GroupeNav[];
}

export const ACCUEIL = { href: '/', label: 'Accueil', icone: '🏠' };

export const ESPACES: EspaceNav[] = [
  {
    id: 'commandes',
    titre: 'Commandes Shopify',
    icone: '🛒',
    couleur: 'sky',
    description: 'Préparer, imprimer et expédier les commandes du site et de TikTok.',
    // Retour utilisateur du 2026-12-18 : pas d'écran de tuiles, le menu ouvre directement les
    // commandes (Pin's perso est un bouton sur cette page). Pin's perso reste listé ici pour la
    // recherche du menu et pour que la ligne reste allumée sur cette page.
    lienDirect: '/commandes-shopify',
    groupes: [
      {
        titre: 'Expédition',
        liens: [
          { href: '/commandes-shopify', label: 'Commandes Shopify', icone: '🛒', description: 'Les commandes à préparer et les étiquettes.' },
          { href: '/pins-perso', label: "Pin's perso à imprimer", icone: '🖨️', description: 'Les photos des pin’s personnalisés à imprimer.' },
        ],
      },
    ],
  },
  {
    id: 'organisation',
    titre: 'Organisation',
    icone: '🗂️',
    couleur: 'amber',
    description: 'Les pop-ups, l’équipe, le planning et l’administratif.',
    groupes: [
      {
        titre: 'Pop-ups',
        liens: [
          { href: '/pop-ups', label: 'Pop-ups', icone: '🏪', description: 'Les pop-ups, leurs infos et leurs réglages.' },
          {
            href: '/planning',
            label: 'Planning',
            icone: '📅',
            description: 'Qui travaille où et quand.',
            aTravailler: true,
            pourquoi: 'Planning proposé automatiquement à partir des dispos de l’équipe.',
          },
        ],
      },
      {
        titre: 'Équipe',
        liens: [
          { href: '/equipe', label: 'Équipe', icone: '👥', description: 'Les fiches de l’équipe et leurs droits.', admin: true },
          { href: '/pointage', label: 'Pointage (QR codes)', icone: '⏱️', description: 'Arrivées et départs pointés en pop-up.', admin: true },
          { href: '/informations', label: 'Informations (guides)', icone: 'ℹ️', description: 'Les guides affichés dans l’appli.', admin: true },
        ],
      },
      {
        titre: 'Administratif',
        liens: [
          { href: '/export-comptable', label: 'Export comptable', icone: '🧾', description: 'Les fichiers pour le comptable.' },
        ],
      },
    ],
  },
  {
    id: 'finance',
    titre: 'Finance',
    icone: '💰',
    couleur: 'emerald',
    description: 'Ce qui rentre, ce qui sort et ce qu’on gagne.',
    groupes: [
      {
        titre: 'Résultats',
        liens: [
          { href: '/rentabilite', label: 'Bénéfice par jour', icone: '📈', description: 'Gain net du site et de TikTok, jour par jour.', admin: true },
          { href: '/ventes', label: 'Ventes', icone: '💰', description: 'Le chiffre d’affaires par pop-up et par jour.' },
        ],
      },
      {
        titre: 'Trésorerie',
        liens: [
          { href: '/tresorerie', label: 'Trésorerie', icone: '🏦', description: 'Les entrées et sorties prévues, mois par mois.' },
          { href: '/charges-recettes', label: 'Charges & recettes', icone: '⚖️', description: 'Les charges fixes et les recettes.' },
          { href: '/trou', label: 'Trou', icone: '🕳️', description: 'Le trou de trésorerie à combler.' },
        ],
      },
    ],
  },
  {
    id: 'produits',
    titre: 'Produits',
    icone: '📌',
    couleur: 'pink',
    description: 'Les pin’s, les packs et les fiches TikTok.',
    groupes: [
      {
        titre: "Pin's",
        liens: [
          { href: '/pins', label: "Pin's", icone: '📌', description: 'Le catalogue des pin’s.' },
          { href: '/pins-unite', label: "Pin's à l'unité", icone: '🔗', description: 'Les pin’s vendus un par un sur le site.' },
          { href: '/packs', label: "Packs de pin's", icone: '🎁', description: 'Les packs et ce qu’ils contiennent.' },
        ],
      },
      {
        titre: 'TikTok',
        liens: [{ href: '/tiktok-shop', label: 'Fiches TikTok', icone: '🎵', description: 'Les produits en vente sur TikTok Shop.' }],
      },
    ],
  },
  {
    id: 'logistique',
    titre: 'Logistique',
    icone: '🚚',
    couleur: 'orange',
    description: 'Le stock, les prix, les fournisseurs, les revendeurs et les envois.',
    groupes: [
      {
        titre: 'Stock et prix',
        liens: [
          { href: '/stock', label: 'Stock pop-up', icone: '📊', description: 'Le stock de chaque pop-up.' },
          { href: '/stock-paires', label: 'Stock de paires', icone: '👟', description: 'Stock voulu de chaque pop-up et paires à ramener.', admin: true },
          { href: '/stock-coques', label: 'Stock de coques', icone: '📱', description: 'Stock voulu de chaque pop-up et coques à ramener.', admin: true },
          { href: '/pins-prix', label: "Prix des pin's", icone: '💶', description: 'Les prix de vente par modèle.' },
        ],
      },
      {
        titre: 'Commandes et envois',
        liens: [
          { href: '/commandes', label: 'Commandes fournisseurs', icone: '📦', description: 'Les commandes passées aux fournisseurs.' },
          { href: '/profil-expedition', label: "Profil d'expédition", icone: '🚚', description: 'Les profils d’expédition des produits Shopify.' },
          { href: '/commandes-revendeurs', label: 'Commandes revendeurs', icone: '🤝', description: 'Les commandes des revendeurs.' },
        ],
      },
    ],
  },
  {
    id: 'analyse',
    titre: 'Analyse',
    icone: '📊',
    couleur: 'violet',
    description: 'Le site et TikTok : ce qui marche et ce qui ne marche pas.',
    groupes: [
      {
        titre: 'Ventes en ligne',
        liens: [
          { href: '/statistiques-site', label: 'Statistiques site', icone: '📈', description: 'Visites, paniers et achats du site.' },
          { href: '/tiktok-shop/analyse', label: 'Analyse TikTok & rentabilité', icone: '🎵', description: 'Les ventes TikTok et ce qu’elles rapportent.', admin: true },
        ],
      },
      {
        // Retour utilisateur du 2026-12-18 : l'analyse des pubs va dans Analyse, les changements
        // de budget dans Tâches quotidiennes.
        titre: 'Publicité',
        liens: [
          { href: '/pubs-meta', label: 'Pubs Meta', icone: '📣', description: 'Chaque campagne, ensemble et pub : ce qui rapporte et ce qui coûte.', admin: true },
          { href: '/pubs', label: 'Dépenses pub par canal', icone: '💸', description: 'Meta, TikTok, Snap : ce qu’on paie chaque mois (Qonto).', admin: true },
        ],
      },
    ],
  },
  {
    id: 'taches',
    titre: 'Tâches quotidiennes',
    icone: '✅',
    couleur: 'teal',
    // Retour utilisateur du 2026-12-18 : pas une checklist, mais les actions qui font grandir la
    // marque (affiliations, campagnes mail, pubs Meta…).
    description: 'Les actions à faire chaque jour pour faire grandir la marque.',
    groupes: [
      {
        titre: 'TikTok',
        liens: [
          {
            href: '/tiktok-shop/createurs',
            label: 'Faire des affiliations',
            icone: '🤝',
            description: 'Trouver des créateurs TikTok et leur proposer nos produits.',
            admin: true,
            aTravailler: true,
            pourquoi: 'Demandes d’affiliation en un bouton, puis relances par mail automatiques.',
          },
        ],
      },
      {
        titre: 'Mails',
        liens: [
          {
            href: '/mails',
            label: 'Lancer une campagne mail',
            icone: '✉️',
            description: 'Écrire, cibler et programmer un mail aux clients.',
            admin: true,
            aTravailler: true,
            pourquoi: 'Créer une campagne, choisir les clients, programmer en un clic.',
          },
        ],
      },
      {
        titre: 'Pubs',
        liens: [
          {
            href: '/pubs-meta/optimiser',
            label: 'Optimiser les pubs Meta',
            icone: '📣',
            description: 'Les conseils du jour, les budgets et les pauses, envoyés à Meta en un clic.',
            admin: true,
          },
        ],
      },
    ],
  },
  // Écrans mis de côté (produits, sabots, sabots-custom, produits-complementaires, clients,
  // recommandations, ajouts-panier, assistant) : toujours sur le disque, à rajouter ici le jour où
  // ils sont repris.
];

export function lienEspace(e: EspaceNav): string {
  return e.lienDirect ?? `/espace/${e.id}`;
}

export function liensDe(e: EspaceNav): LienNav[] {
  return e.groupes.flatMap((g) => g.liens);
}

/** Une page est « dans » un lien si c'est la même ou une sous-page : `/commandes` ne doit pas
 * s'allumer sur `/commandes-shopify`, ni `/pins` sur `/pins-perso`. */
export function cheminCorrespond(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface DroitsHub {
  role: string;
  voirChiffresTousPopups: boolean;
}

/** Ce que chaque rôle voit (mêmes règles qu'avant la refonte) :
 * - admin : tout ;
 * - comptable : le Planning seulement ;
 * - chiffres : Ventes seulement ;
 * - local : tout sauf Finance et les pages admin, avec Ventes si « voir les chiffres de tous les
 *   pop-ups ». */
export function espacesVisibles({ role, voirChiffresTousPopups }: DroitsHub): EspaceNav[] {
  const garder = (filtre: (l: LienNav, e: EspaceNav) => boolean) =>
    ESPACES.map((e) => ({
      ...e,
      groupes: e.groupes.map((g) => ({ ...g, liens: g.liens.filter((l) => filtre(l, e)) })).filter((g) => g.liens.length),
    })).filter((e) => e.groupes.length);

  if (role === 'admin') return ESPACES;
  if (role === 'comptable') return garder((l) => l.href === '/planning');
  if (role === 'chiffres') return garder((l) => l.href === '/ventes');
  return garder((l, e) => !l.admin && (e.id !== 'finance' || (voirChiffresTousPopups && l.href === '/ventes')));
}

/** Pages marquées « à travailler », avec leur catégorie (pour l'accueil). */
export const PAGES_A_TRAVAILLER = ESPACES.flatMap((e) =>
  liensDe(e)
    .filter((l) => l.aTravailler)
    .map((l) => ({ ...l, espace: e.titre, espaceIcone: e.icone })),
);
