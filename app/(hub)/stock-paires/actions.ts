'use server';

import { revalidatePath } from 'next/cache';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Stock de paires par pop-up (migration 0165 de l'app) : stock initial pointure par pointure et
 * démarrage du compteur des ventes SumUp. Mêmes tables que l'app, pas de miroir hub_*. */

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

export async function chargerBesoins(popUpId: string): Promise<BesoinChaussure[]> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase.rpc('chaussures_besoins', { p_pop_up: popUpId });
  if (error) throw new Error(error.message);
  return (data ?? []) as BesoinChaussure[];
}

export async function definirStockInitialPopUp(popUpId: string, chaussureId: string, quantite: number) {
  await exigerAdmin();
  if (!Number.isInteger(quantite) || quantite < 0) throw new Error('Quantité invalide.');
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase
    .from('chaussures_stock_pop_up')
    .upsert({ pop_up_id: popUpId, chaussure_id: chaussureId, stock_initial: quantite, maj_le: new Date().toISOString() });
  if (error) throw new Error(error.message);
  revalidatePath('/stock-paires');
}

/** Recopie le stock cible commun (écran Stock cible) comme stock initial de ce pop-up. */
export async function copierStockCible(popUpId: string) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data: stock, error: e1 } = await supabase.from('chaussures_stock').select('id, stock_initial');
  if (e1) throw new Error(e1.message);
  const { error } = await supabase.from('chaussures_stock_pop_up').upsert(
    (stock ?? []).map((s) => ({
      pop_up_id: popUpId,
      chaussure_id: s.id as string,
      stock_initial: Math.max(0, Math.round(Number(s.stock_initial) || 0)),
      maj_le: new Date().toISOString(),
    })),
  );
  if (error) throw new Error(error.message);
  revalidatePath('/stock-paires');
}

/** « Le stock est complet aujourd'hui » : les ventes, réceptions et commandes comptent à partir de
 * maintenant. À refaire après un vrai comptage si le stock a dérivé (vol, échange, erreur). */
export async function demarrerCompteur(popUpId: string) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('pop_ups')
    .update({ chaussures_compteur_depuis: new Date().toISOString() })
    .eq('id', popUpId)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error('Pop-up introuvable ou modification refusée.');
  revalidatePath('/stock-paires');
}

export async function arreterCompteur(popUpId: string) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('pop_ups')
    .update({ chaussures_compteur_depuis: null })
    .eq('id', popUpId)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error('Pop-up introuvable ou modification refusée.');
  revalidatePath('/stock-paires');
}

export async function actualiserCommande(popUpId: string): Promise<BesoinChaussure[]> {
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase.rpc('chaussures_actualiser', { p_pop_up: popUpId });
  if (error) throw new Error(error.message);
  return chargerBesoins(popUpId);
}
