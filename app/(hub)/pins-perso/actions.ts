'use server';

import { revalidatePath } from 'next/cache';

import { exigerAccesEcriture } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { paginerToutesLesLignes } from '@/lib/supabase/pagination';

const REGEX_IMAGE = /^https?:\/\/\S+\.(png|jpe?g|webp|gif|heic)(\?\S*)?$/i;

export type PinPerso = {
  imageUrl: string;
  proprieteNom: string;
  shopifyId: number;
  commandeNom: string;
  client: string;
  creeLe: string;
  titreProduit: string;
  variante: string | null;
  quantite: number;
  /** Pin's à imprimer pour cette photo : quantité de la ligne × option « Quantité » du produit
   * (« Pin's personnalisé avec photo », variantes 1/2/3/5/10 : « 2 » = 2 pin's de la même photo). */
  exemplaires: number;
  statutExpedition: string | null;
  autresProprietes: { nom: string; valeur: string }[];
  imprimeLe: string | null;
  /** Commande encore à préparer (sinon : ancienne commande, affichée seulement pour réimprimer). */
  aPreparer: boolean;
};

type Ligne = {
  titre: string;
  variante: string | null;
  quantite: number;
  proprietes?: { nom: string; valeur: string }[];
};

/** Photos de pin's perso à imprimer, avec leur statut d'impression (table pins_perso_impressions,
 * migration 0144). Une ligne de commande peut porter une photo ; une commande peut en avoir
 * plusieurs. Les plus anciennes d'abord : ce sont les plus urgentes.
 *
 * Correctif du 2026-12-17 (« il n'y a jamais de pin's perso qui descend ») : la requête n'était pas
 * paginée et triait du plus ancien au plus récent, donc PostgREST (1000 lignes max) ne renvoyait
 * que les commandes de l'été, jamais les récentes. On ne lit plus que les 45 derniers jours, en
 * paginant, et on ne garde que les commandes encore à préparer : pas encore d'étiquette
 * (a_creer / partielle), ou étiquette imprimée et commande « à faire » dans Commandes web. Une
 * commande « expédiée » absente de Commandes web est partie par un autre circuit (vérifié le
 * 2026-12-17 : ~100 photos de novembre déjà envoyées remontaient sinon). Les autres commandes des
 * 60 derniers jours sont renvoyées aussi (aPreparer: false) pour l'onglet « Réimprimer ». */
const JOURS_FENETRE = 60;

/** Demande du 2026-12-21 (« tu ne prends pas en compte les fois où il y a deux pin's perso dans la
 * commande ») : la variante du produit photo est un nombre de pin's (1, 2, 3, 5, 10), pas un
 * modèle. Seulement pour le produit « avec photo » : le PVC (50 à 1000) ne passe pas par ce PDF. */
function exemplairesParPhoto(l: Ligne): number {
  const qte = Math.max(1, Number(l.quantite) || 1);
  const v = (l.variante ?? '').trim();
  const parVariante = /avec photo/i.test(l.titre) && /^\d{1,2}$/.test(v) ? Number(v) : 1;
  return qte * Math.max(1, parVariante);
}

export async function chargerPinsPerso(): Promise<PinPerso[]> {
  const supabase = await creerClientSupabaseServeur();
  const depuis = new Date(Date.now() - JOURS_FENETRE * 24 * 3600 * 1000).toISOString();
  type LigneCache = { shopify_id: number; nom: string; client: string; cree_le: string; lignes: unknown; statut_expedition: string | null };
  const [commandes, { data: impressions }, aFaire] = await Promise.all([
    paginerToutesLesLignes<LigneCache>((debut, fin) =>
      supabase
        .from('hub_commandes_shopify_cache')
        .select('shopify_id, nom, client, cree_le, lignes, statut_expedition')
        .gte('cree_le', depuis)
        .neq('statut_expedition', 'annulee')
        .order('cree_le', { ascending: true })
        .range(debut, fin),
    ),
    supabase.from('pins_perso_impressions').select('image_url, imprime_le'),
    paginerToutesLesLignes<{ shopify_order_id: number }>((debut, fin) =>
      supabase.from('commandes_web').select('shopify_order_id').eq('statut', 'a_faire').range(debut, fin),
    ),
  ]);
  const commandesAFaire = new Set(aFaire.map((f) => Number(f.shopify_order_id)));
  const estAPreparer = (c: { shopify_id: number; statut_expedition: string | null }) =>
    c.statut_expedition === 'a_creer' || c.statut_expedition === 'partielle' || commandesAFaire.has(Number(c.shopify_id));

  const imprimes = new Map((impressions ?? []).map((i) => [i.image_url as string, i.imprime_le as string]));
  const resultat: PinPerso[] = [];

  for (const c of commandes) {
    const aPreparer = !['livree', 'archivee', 'perdue'].includes(c.statut_expedition ?? '') && estAPreparer(c);
    for (const l of (c.lignes ?? []) as Ligne[]) {
      const props = l.proprietes ?? [];
      for (const p of props) {
        const url = String(p.valeur ?? '').trim();
        if (!REGEX_IMAGE.test(url)) continue;
        resultat.push({
          imageUrl: url,
          proprieteNom: p.nom,
          shopifyId: Number(c.shopify_id),
          commandeNom: c.nom,
          client: c.client,
          creeLe: c.cree_le,
          titreProduit: l.titre,
          variante: l.variante,
          quantite: l.quantite,
          exemplaires: exemplairesParPhoto(l),
          statutExpedition: c.statut_expedition,
          autresProprietes: props.filter((x) => x !== p && !REGEX_IMAGE.test(String(x.valeur ?? '').trim())),
          imprimeLe: imprimes.get(url) ?? null,
          aPreparer,
        });
      }
    }
  }
  return resultat;
}

/** Marque d'un coup comme imprimées toutes les photos mises dans le PDF (demande du 2026-12-11 :
 * une fois le PDF sorti, c'est fait ; le prochain PDF ne doit contenir que les nouvelles photos).
 * Upsert : réimprimer une photo déjà marquée ne change rien. */
export async function marquerImprimesAction(pins: { imageUrl: string; shopifyId: number; commandeNom: string }[]) {
  await exigerAccesEcriture();
  if (pins.length === 0) return;
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase.from('pins_perso_impressions').upsert(
    pins.map((p) => ({ image_url: p.imageUrl, shopify_id: p.shopifyId, commande_nom: p.commandeNom })),
    { onConflict: 'image_url', ignoreDuplicates: true },
  );
  if (error) throw new Error(error.message);
  revalidatePath('/pins-perso');
}

export async function marquerImprimeAction(imageUrl: string, shopifyId: number, commandeNom: string, imprime: boolean) {
  await exigerAccesEcriture();
  const supabase = await creerClientSupabaseServeur();
  if (imprime) {
    const { error } = await supabase
      .from('pins_perso_impressions')
      .upsert({ image_url: imageUrl, shopify_id: shopifyId, commande_nom: commandeNom }, { onConflict: 'image_url' });
    if (error) throw new Error(error.message);
  } else {
    // .select() : sans lui, un refus RLS sur un delete passe silencieusement (cf. mémoire projet).
    const { error } = await supabase.from('pins_perso_impressions').delete().eq('image_url', imageUrl).select();
    if (error) throw new Error(error.message);
  }
  revalidatePath('/pins-perso');
}
