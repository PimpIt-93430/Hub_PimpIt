'use server';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { importerHistorique, synchroniserBoutiques, type EtatImportTikTok } from '@/lib/tiktok';

export type EtatImport = EtatImportTikTok;

/** Une étape d'import (une page de commandes, ou les finances d'une boutique). Le client relance
 * tant que `termine` est faux — chaque appel reste court (limite de durée des fonctions Vercel). */
export async function etapeImportAction(etat: EtatImport | null) {
  await exigerAdmin();
  if (!etat) await synchroniserBoutiques();
  return importerHistorique(etat ?? undefined);
}

/** Une ligne par mois (fonction tiktok_analyse, migration 0148). Montants TikTok signés comme dans
 * ses relevés : ventes et port reçus positifs, remboursements / réductions / frais négatifs. */
export type LigneMois = {
  mois: string;
  commandes: number;
  annulees: number;
  articles: number;
  pins_unite: number; // pin's vendus à l'unité
  packs: number;
  pins_packs: number; // pin's contenus dans les packs (nombre lu dans le nom)
  crocs: number; // paires de Crocs
  fourrures: number;
  paye_clients: number; // total des commandes non annulées (date de commande)
  ventes_brutes: number; // GMV : produits au prix affiché
  remboursements: number;
  reductions_vendeur: number; // codes promo / réductions payés par toi
  port_client: number; // port payé par les clients
  port_tiktok: number; // livraison gratuite remboursée par TikTok
  port_net: number; // total expédition du relevé (dont étiquettes achetées via TikTok, retours)
  frais: number; // total des frais TikTok
  commission: number;
  promo_smart: number;
  affilies: number;
  pub_gmv_max: number;
  revenu: number;
  verse: number; // réellement versé par TikTok
  pub_carte: number; // pub TikTok payée par carte (Qonto), positif
};

export type AnalyseTikTok = {
  nbCommandes: number;
  annulees: number;
  premiere: string | null;
  derniere: string | null;
  dernierPaiement: string | null;
  pubMajLe: string | null;
  parMois: LigneMois[];
  parPays: { pays: string; commandes: number; ca: number }[];
  produits: { titre: string; sku: string | null; quantite: number; ca: number; commandes: number }[];
};

/** Tous les chiffres sont calculés dans la base (fonction tiktok_analyse) : lire les commandes une
 * par une plafonnait à 1 000 lignes (limite Supabase) sur 17 000+ commandes. */
export async function chargerAnalyse(): Promise<AnalyseTikTok | null> {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase.rpc('tiktok_analyse');
  if (error) throw new Error(error.message);
  const r = data as AnalyseTikTok | null;
  if (!r || !r.nbCommandes) return null;
  // Les montants numeric de Postgres peuvent arriver en texte : on normalise.
  r.parMois = r.parMois.map((m) => {
    const l = { ...m } as Record<string, unknown>;
    for (const k of Object.keys(l)) if (k !== 'mois') l[k] = Number(l[k] ?? 0);
    return l as LigneMois;
  });
  return r;
}
