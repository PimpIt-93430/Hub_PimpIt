// Règles de livraison (cf. retour utilisateur du 2026-09-05 : "dans les règles il faudrait que tu
// mettes toutes les possibilités shopify avec poids et destination et moi je match avec mes règles
// comme ça c'est simple et tout le reste de la logique tu enlèves") — réécriture complète, simple à
// dessein : une règle = (mode de livraison Shopify EXACT, poids, destination) → transporteur/code
// EXACT choisi par l'utilisateur, sans mot-clé approximatif, sans zone implicite, sans "on retombe
// sur le moins cher" ni "léger + France → La Poste par défaut". Si aucune règle ne correspond
// exactement, rien n'est proposé — jamais de logique cachée à décrypter en cas de souci.
//
// Historique : d'abord un matching par sous-chaîne (motCle inclus dans le texte Shopify) avec un
// champ zone séparé et un flag legerUniquement — source de plusieurs bugs réels (une règle
// "Shipped by Seller" qui matchait presque toutes les commandes, un flag legerUniquement laissé par
// erreur sur des règles qui devaient s'appliquer aux deux poids...). Abandonné au profit d'un
// matching exact sur liste fermée de possibilités (cf. actions.ts listerPossibilitesExpedition,
// interrogée en direct depuis la config Shopify — toujours à jour, pas de texte à deviner).

export type ClassePoids = 'leger' | 'lourd' | 'tous';
export type ClasseDestination = 'france' | 'international' | 'tous';
export type Transporteur = 'laposte' | 'sendcloud';

export interface RegleLivraison {
  id: string;
  /** Texte EXACT du mode de livraison Shopify (CommandeShopify.moyenExpedition), ex. "Livraison en
   * point relais (Sélectionnez votre point relais après le paiement)" — plus de sous-chaîne
   * approximative, choisi dans la liste des possibilités réelles de la boutique. */
  moyenExpedition: string;
  poids: ClassePoids;
  destination: ClasseDestination;
  transporteur: Transporteur;
  /** Sendcloud uniquement (shipping_option_code) — vide/ignoré si transporteur === 'laposte'
   * (tarif contractuel fixe, cf. lib/laposte.ts PRIX_LETTRE_VERTE_SUIVIE_HT, pas de code à choisir). */
  code: string;
  /** Code ISO du pays visé (ex. 'BE') — '' = règle générale (France/International/Tous). Cf. retour
   * utilisateur du 2026-12-10 : "il faut que je puisse créer des règles par pays". Une règle pays
   * est PRIORITAIRE sur la règle générale de la même ligne (mode de livraison × poids). */
  pays: string;
}

/** Pays proposés pour une règle par pays — nom affiché en français. */
export const PAYS_REGLES: { code: string; nom: string }[] = [
  { code: 'DE', nom: 'Allemagne' },
  { code: 'AT', nom: 'Autriche' },
  { code: 'BE', nom: 'Belgique' },
  { code: 'BG', nom: 'Bulgarie' },
  { code: 'CY', nom: 'Chypre' },
  { code: 'HR', nom: 'Croatie' },
  { code: 'DK', nom: 'Danemark' },
  { code: 'ES', nom: 'Espagne' },
  { code: 'EE', nom: 'Estonie' },
  { code: 'FI', nom: 'Finlande' },
  { code: 'GR', nom: 'Grèce' },
  { code: 'GP', nom: 'Guadeloupe' },
  { code: 'GF', nom: 'Guyane' },
  { code: 'HU', nom: 'Hongrie' },
  { code: 'IE', nom: 'Irlande' },
  { code: 'IT', nom: 'Italie' },
  { code: 'RE', nom: 'La Réunion' },
  { code: 'LV', nom: 'Lettonie' },
  { code: 'LT', nom: 'Lituanie' },
  { code: 'LU', nom: 'Luxembourg' },
  { code: 'MT', nom: 'Malte' },
  { code: 'MQ', nom: 'Martinique' },
  { code: 'YT', nom: 'Mayotte' },
  { code: 'MC', nom: 'Monaco' },
  { code: 'NO', nom: 'Norvège' },
  { code: 'NL', nom: 'Pays-Bas' },
  { code: 'PL', nom: 'Pologne' },
  { code: 'PT', nom: 'Portugal' },
  { code: 'CZ', nom: 'République tchèque' },
  { code: 'RO', nom: 'Roumanie' },
  { code: 'GB', nom: 'Royaume-Uni' },
  { code: 'SK', nom: 'Slovaquie' },
  { code: 'SI', nom: 'Slovénie' },
  { code: 'SE', nom: 'Suède' },
  { code: 'CH', nom: 'Suisse' },
];

export function nomPays(code: string): string {
  return PAYS_REGLES.find((p) => p.code === code)?.nom ?? code;
}

export const CLE_REGLES_LIVRAISON = 'regles-livraison-v2';

export const REGLES_PAR_DEFAUT: RegleLivraison[] = [];

/** Règle correspondant EXACTEMENT au mode de livraison Shopify de la commande, à son poids et à sa
 * destination — pas de sous-chaîne, pas de "plus proche". `poids: 'tous'`/`destination: 'tous'` sur
 * une règle la fait matcher indépendamment du poids/de la destination réels. null si aucune règle ne
 * correspond : c'est le signal "rien à faire ici", pas une absence d'information à combler par une
 * logique de repli. */
/** Cf. retour utilisateur du 2026-09-05 : les DOM (Guadeloupe, Martinique, Réunion, Guyane,
 * Mayotte) sont juridiquement la France et desservis par le réseau postal domestique de La Poste
 * (cf. lib/laposte.ts CODES_PAYS_NUMERIQUES) — mais PAS par les transporteurs tiers agrégés par
 * Sendcloud (Mondial Relay confirmé en direct comme ne desservant pas ces destinations). Compte donc
 * comme "France" seulement pour matcher une règle La Poste ; reste "international" pour une règle
 * Sendcloud, qui a besoin d'un vrai code dédié aux DOM (ex. colissimo:home-overseas/fr). */
const CODES_PAYS_DOM = ['GP', 'MQ', 'RE', 'GF', 'YT'];

export function trouverRegle(
  regles: RegleLivraison[],
  moyenExpedition: string | null,
  poids: 'leger' | 'lourd',
  paysCode: string | null,
): RegleLivraison | null {
  if (!moyenExpedition) return null;
  const code = (paysCode ?? '').toUpperCase();
  const estFrance = code === 'FR';
  const estDom = CODES_PAYS_DOM.includes(code);
  // Règle pour CE pays d'abord (cf. retour utilisateur du 2026-12-10) — le pays suffit, la classe
  // destination est ignorée ; sinon la règle générale, comme avant.
  const reglePays = regles.find(
    (r) =>
      r.pays &&
      r.pays === code &&
      r.moyenExpedition === moyenExpedition &&
      (r.poids === 'tous' || r.poids === poids) &&
      // Règle pays créée mais transporteur pas encore choisi : ne bloque pas la règle générale.
      (r.transporteur === 'laposte' || r.code !== ''),
  );
  if (reglePays) return reglePays;
  return (
    regles.find((r) => {
      if (r.pays) return false;
      if (r.moyenExpedition !== moyenExpedition) return false;
      if (r.poids !== 'tous' && r.poids !== poids) return false;
      if (r.destination === 'tous') return true;
      if (r.destination === 'france') return estFrance || (estDom && r.transporteur === 'laposte');
      return !estFrance && !(estDom && r.transporteur === 'laposte');
    }) ?? null
  );
}

/** Migre d'anciennes règles (motCle/zone/legerUniquement, cf. historique ci-dessus) — pas de
 * correspondance fiable vers le nouveau modèle (matching exact vs sous-chaîne), donc repart de zéro
 * plutôt que de faire semblant de migrer des règles qui matcheraient différemment. */
function migrer(brut: unknown): RegleLivraison[] {
  if (!Array.isArray(brut)) return REGLES_PAR_DEFAUT;
  return brut
    .filter((r) => r && typeof r === 'object' && 'moyenExpedition' in r)
    .map((r: any) => ({
      id: String(r?.id ?? `regle-${Date.now()}-${Math.random()}`),
      moyenExpedition: String(r?.moyenExpedition ?? ''),
      poids: r?.poids === 'leger' || r?.poids === 'lourd' ? r.poids : 'tous',
      destination: r?.destination === 'france' || r?.destination === 'international' ? r.destination : 'tous',
      transporteur: r?.transporteur === 'laposte' ? 'laposte' : 'sendcloud',
      code: typeof r?.code === 'string' ? r.code : '',
      pays: '',
    }));
}

/** Lecture seule de l'ancien stockage localStorage — sert uniquement à la migration ponctuelle vers
 * la base partagée (cf. CommandesShopifyClient.tsx) depuis que les règles ne sont plus écrites ici
 * (retour utilisateur du 2026-09-14 : "il faut que ce soit les mêmes règles pour tous les profils
 * et tous les ordinateurs" — un localStorage par navigateur ne pouvait pas le faire). */
export function chargerReglesLivraisonLocales(): RegleLivraison[] {
  try {
    const sauvegarde = localStorage.getItem(CLE_REGLES_LIVRAISON);
    return sauvegarde ? migrer(JSON.parse(sauvegarde)) : REGLES_PAR_DEFAUT;
  } catch {
    return REGLES_PAR_DEFAUT;
  }
}
