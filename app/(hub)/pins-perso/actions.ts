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
  statutExpedition: string | null;
  autresProprietes: { nom: string; valeur: string }[];
  imprimeLe: string | null;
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
 * paginant, et on écarte les commandes annulées, livrées, ou déjà préparées par le local
 * (Commandes web « faite » : le pin's est parti avec le colis). */
const JOURS_FENETRE = 45;

export async function chargerPinsPerso(): Promise<PinPerso[]> {
  const supabase = await creerClientSupabaseServeur();
  const depuis = new Date(Date.now() - JOURS_FENETRE * 24 * 3600 * 1000).toISOString();
  type LigneCache = { shopify_id: number; nom: string; client: string; cree_le: string; lignes: unknown; statut_expedition: string | null };
  const [commandes, { data: impressions }, faites] = await Promise.all([
    paginerToutesLesLignes<LigneCache>((debut, fin) =>
      supabase
        .from('hub_commandes_shopify_cache')
        .select('shopify_id, nom, client, cree_le, lignes, statut_expedition')
        .gte('cree_le', depuis)
        .not('statut_expedition', 'in', '(annulee,livree,archivee)')
        .order('cree_le', { ascending: true })
        .range(debut, fin),
    ),
    supabase.from('pins_perso_impressions').select('image_url, imprime_le'),
    paginerToutesLesLignes<{ shopify_order_id: number }>((debut, fin) =>
      supabase.from('commandes_web').select('shopify_order_id').eq('statut', 'faite').gte('created_at', depuis).range(debut, fin),
    ),
  ]);
  const commandesFaites = new Set(faites.map((f) => Number(f.shopify_order_id)));

  const imprimes = new Map((impressions ?? []).map((i) => [i.image_url as string, i.imprime_le as string]));
  const resultat: PinPerso[] = [];

  for (const c of commandes) {
    if (commandesFaites.has(Number(c.shopify_id))) continue;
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
          statutExpedition: c.statut_expedition,
          autresProprietes: props.filter((x) => x !== p && !REGEX_IMAGE.test(String(x.valeur ?? '').trim())),
          imprimeLe: imprimes.get(url) ?? null,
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
