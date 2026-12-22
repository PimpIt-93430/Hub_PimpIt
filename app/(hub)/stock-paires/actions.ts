'use server';

import { revalidatePath } from 'next/cache';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Stock de paires (migrations 0165-0168 de l'app) et de coques (0170) par pop-up : stock voulu
 * (colonne stock_initial) et démarrage du compteur des ventes SumUp — à ramener = stock voulu −
 * restantes − en route. Mêmes tables que l'app, pas de miroir hub_*. */

export type CategorieCompteur = 'chaussures' | 'coques';

const CONFIG = {
  chaussures: { table: 'chaussures_stock_pop_up', colonne: 'chaussure_id', compteur: 'chaussures_compteur_depuis', chemin: '/stock-paires', mot: 'paires' },
  coques: { table: 'coques_stock_pop_up', colonne: 'coque_id', compteur: 'coques_compteur_depuis', chemin: '/stock-coques', mot: 'coques' },
} as const;

export interface BesoinChaussure {
  chaussure_id: string;
  couleur: string;
  taille: string;
  stock_initial: number;
  vendues: number;
  recues: number;
  en_route: number;
  stock_estime: number;
  a_ramener: number;
  dans_commande: number;
}

export async function chargerBesoins(popUpId: string, categorie: CategorieCompteur = 'chaussures'): Promise<BesoinChaussure[]> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase.rpc(`${categorie}_besoins`, { p_pop_up: popUpId });
  if (error) throw new Error(error.message);
  return (data ?? []) as BesoinChaussure[];
}

export async function definirStockInitialPopUp(popUpId: string, chaussureId: string, quantite: number, categorie: CategorieCompteur = 'chaussures') {
  const cfg = CONFIG[categorie];
  await exigerAdmin();
  if (!Number.isInteger(quantite) || quantite < 0) throw new Error('Quantité invalide.');
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase
    .from(cfg.table)
    .upsert({ pop_up_id: popUpId, [cfg.colonne]: chaussureId, stock_initial: quantite, maj_le: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

/** Démarre (ou relance) le compteur : les ventes comptent à partir de maintenant, et le stock voulu
 * actuel devient le stock de départ (paires restantes = départ + reçues − vendues, migration 0167). */
export async function demarrerCompteur(popUpId: string, categorie: CategorieCompteur = 'chaussures') {
  await exigerAdmin();
  const cfg = CONFIG[categorie];
  const supabase = await creerClientSupabaseServeur();
  const { data: voulus, error: e1 } = await supabase
    .from(cfg.table)
    .select(`${cfg.colonne}, stock_initial`)
    .eq('pop_up_id', popUpId);
  if (e1) throw new Error(e1.message);
  if ((voulus ?? []).length === 0) throw new Error("Entre d'abord le stock voulu de ce pop-up.");
  // Une commande de paires encore en cours (faite avant le compteur) fausserait le départ : on
  // attend qu'elle soit reçue (le stock voulu est alors vraiment en main).
  const { data: enCours, error: e3 } = await supabase
    .from('commandes_produits')
    .select('demandee_at, lignes:commande_produits_lignes(categorie)')
    .eq('pop_up_id', popUpId)
    .neq('statut', 'recue');
  if (e3) throw new Error(e3.message);
  const avecPaires = ((enCours ?? []) as { demandee_at: string; lignes: { categorie: string }[] }[]).find((c) =>
    c.lignes.some((l) => l.categorie === categorie),
  );
  if (avecPaires) {
    const n = avecPaires.lignes.filter((l) => l.categorie === categorie).length;
    throw new Error(
      `Ce pop-up a encore une commande de ${cfg.mot} en cours (${n} ligne${n > 1 ? 's' : ''}, du ${new Date(avecPaires.demandee_at).toLocaleDateString('fr-FR')}). Démarre le compteur une fois qu'elle est reçue et rangée : le stock voulu sera alors vraiment en main.`,
    );
  }
  const { error: e2 } = await supabase.from(cfg.table).upsert(
    ((voulus ?? []) as unknown as Record<string, unknown>[]).map((v) => ({
      pop_up_id: popUpId,
      [cfg.colonne]: v[cfg.colonne] as string,
      stock_initial: v.stock_initial as number,
      stock_depart: v.stock_initial as number,
      maj_le: new Date().toISOString(),
    })),
  );
  if (e2) throw new Error(e2.message);
  const { data, error } = await supabase
    .from('pop_ups')
    .update({ [cfg.compteur]: new Date().toISOString() })
    .eq('id', popUpId)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error('Pop-up introuvable ou modification refusée.');
  revalidatePath(cfg.chemin);
}

export async function arreterCompteur(popUpId: string, categorie: CategorieCompteur = 'chaussures') {
  await exigerAdmin();
  const cfg = CONFIG[categorie];
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('pop_ups')
    .update({ [cfg.compteur]: null })
    .eq('id', popUpId)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error('Pop-up introuvable ou modification refusée.');
  revalidatePath(cfg.chemin);
}

export async function actualiserCommande(popUpId: string, categorie: CategorieCompteur = 'chaussures'): Promise<BesoinChaussure[]> {
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase.rpc(`${categorie}_actualiser`, { p_pop_up: popUpId });
  if (error) throw new Error(error.message);
  return chargerBesoins(popUpId, categorie);
}
