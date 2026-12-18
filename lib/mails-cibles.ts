/** Cibles des campagnes mail (2026-12-18). Une campagne ne part qu'aux abonnés autorisés
 * (ni désinscrits ni adresse en échec), filtrés par achats, pays et origine du contact. */

export type Cible = {
  achat?: 'tous' | 'acheteurs' | 'fideles' | 'jamais';
  pays?: 'tous' | 'FR' | 'BE' | 'CH' | 'LU' | 'DOM' | 'etranger' | 'inconnu';
  source?: 'tous' | 'brevo' | 'popup-site';
};

export const DOM = ['RE', 'MQ', 'GP', 'GF', 'YT', 'PM', 'BL', 'MF', 'NC', 'PF'];

export const CHOIX_CIBLE = {
  achat: [
    ['tous', 'Tout le monde'],
    ['acheteurs', 'Ont déjà acheté'],
    ['fideles', 'Ont acheté 2 fois ou plus'],
    ['jamais', "N'ont jamais acheté"],
  ],
  pays: [
    ['tous', 'Tous les pays'],
    ['FR', 'France métropole'],
    ['DOM', 'DOM-TOM'],
    ['BE', 'Belgique'],
    ['CH', 'Suisse'],
    ['LU', 'Luxembourg'],
    ['etranger', 'Hors France'],
    ['inconnu', 'Pays inconnu'],
  ],
  source: [
    ['tous', 'Toutes origines'],
    ['brevo', 'Repris de Brevo'],
    ['popup-site', 'Pop-up du site'],
  ],
} as const;

export function decrireCible(c: Cible) {
  const lib = (k: keyof typeof CHOIX_CIBLE, v: string | undefined) =>
    (CHOIX_CIBLE[k] as readonly (readonly [string, string])[]).find(([x]) => x === (v ?? 'tous'))?.[1] ?? '';
  return [lib('achat', c.achat), lib('pays', c.pays), lib('source', c.source)].join(' · ');
}

/** Ajoute les filtres de la cible à une requête Supabase sur mail_abonnes. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function filtrerCible<Q extends Record<string, any>>(q: Q, c: Cible): Q {
  let r = q.is('desinscrit_le', null).is('rebond_le', null);
  if (c.achat === 'acheteurs') r = r.gt('nb_commandes', 0);
  if (c.achat === 'fideles') r = r.gte('nb_commandes', 2);
  if (c.achat === 'jamais') r = r.or('nb_commandes.is.null,nb_commandes.eq.0');
  if (c.pays === 'DOM') r = r.in('pays', DOM);
  else if (c.pays === 'etranger') r = r.not('pays', 'is', null).neq('pays', 'FR').not('pays', 'in', `(${DOM.join(',')})`);
  else if (c.pays === 'inconnu') r = r.is('pays', null);
  else if (c.pays && c.pays !== 'tous') r = r.eq('pays', c.pays);
  if (c.source === 'brevo') r = r.eq('source', 'brevo');
  if (c.source === 'popup-site') r = r.eq('source', 'popup-site');
  return r;
}
