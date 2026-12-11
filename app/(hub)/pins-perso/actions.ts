'use server';

import { revalidatePath } from 'next/cache';

import { exigerAccesEcriture } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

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

/** Toutes les photos de pin's perso des commandes du cache (= commandes pas encore livrées, cf.
 * lib/commandes-shopify-cache.ts), avec leur statut d'impression (table pins_perso_impressions,
 * migration 0144). Une ligne de commande peut porter une photo ; une commande peut en avoir
 * plusieurs. Les plus anciennes d'abord : ce sont les plus urgentes à imprimer. */
export async function chargerPinsPerso(): Promise<PinPerso[]> {
  const supabase = await creerClientSupabaseServeur();
  const [{ data: commandes, error }, { data: impressions }] = await Promise.all([
    supabase
      .from('hub_commandes_shopify_cache')
      .select('shopify_id, nom, client, cree_le, lignes, statut_expedition')
      .order('cree_le', { ascending: true }),
    supabase.from('pins_perso_impressions').select('image_url, imprime_le'),
  ]);
  if (error) throw new Error(error.message);

  const imprimes = new Map((impressions ?? []).map((i) => [i.image_url as string, i.imprime_le as string]));
  const resultat: PinPerso[] = [];

  for (const c of commandes ?? []) {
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
