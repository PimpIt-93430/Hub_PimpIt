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

export type LigneMois = {
  mois: string;
  commandes: number;
  annulees: number;
  ca: number; // payé par les clients (produits + port - remises vendeur)
  verse: number; // réellement versé par TikTok (relevés)
  frais: number; // commissions + frais TikTok (négatif)
  expedition: number; // frais d'expédition facturés par TikTok (négatif)
};

export type AnalyseTikTok = {
  nbCommandes: number;
  premiere: string | null;
  derniere: string | null;
  totaux: { ca: number; verse: number; frais: number; expedition: number; panierMoyen: number; tauxAnnulation: number };
  parMois: LigneMois[];
  parPays: { pays: string; commandes: number; ca: number }[];
  produits: { titre: string; sku: string | null; quantite: number; ca: number; commandes: number }[];
};

/** Tous les chiffres sont calculés dans la base (fonction tiktok_analyse, migration 0146) : lire
 * les commandes une par une plafonnait à 1 000 lignes (limite Supabase) sur 17 000+ commandes. */
export async function chargerAnalyse(): Promise<AnalyseTikTok | null> {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase.rpc('tiktok_analyse');
  if (error) throw new Error(error.message);
  const r = data as {
    nbCommandes: number;
    annulees: number;
    premiere: string | null;
    derniere: string | null;
    ca: number;
    verse: number;
    frais: number;
    expedition: number;
    parMois: LigneMois[];
    parPays: AnalyseTikTok['parPays'];
    produits: AnalyseTikTok['produits'];
  } | null;
  if (!r || !r.nbCommandes) return null;
  const valides = r.nbCommandes - r.annulees;
  return {
    nbCommandes: r.nbCommandes,
    premiere: r.premiere,
    derniere: r.derniere,
    totaux: {
      ca: r.ca,
      verse: r.verse,
      frais: r.frais,
      expedition: r.expedition,
      panierMoyen: valides ? r.ca / valides : 0,
      tauxAnnulation: r.nbCommandes ? r.annulees / r.nbCommandes : 0,
    },
    parMois: r.parMois,
    parPays: r.parPays,
    produits: r.produits,
  };
}
