'use server';

import { revalidatePath } from 'next/cache';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Stock de paires par pop-up (migrations 0165-0166 de l'app) : stock voulu pointure par pointure
 * (colonne stock_initial) et démarrage du compteur des ventes SumUp (à ramener = vendues). Mêmes tables que l'app, pas de miroir hub_*. */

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
}

/** Démarre (ou relance) le compteur : les ventes comptent à partir de maintenant, et le stock voulu
 * actuel devient le stock de départ (paires restantes = départ + reçues − vendues, migration 0167). */
export async function demarrerCompteur(popUpId: string) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data: voulus, error: e1 } = await supabase
    .from('chaussures_stock_pop_up')
    .select('chaussure_id, stock_initial')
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
    c.lignes.some((l) => l.categorie === 'chaussures'),
  );
  if (avecPaires) {
    const n = avecPaires.lignes.filter((l) => l.categorie === 'chaussures').length;
    throw new Error(
      `Ce pop-up a encore une commande de paires en cours (${n} ligne${n > 1 ? 's' : ''}, du ${new Date(avecPaires.demandee_at).toLocaleDateString('fr-FR')}). Démarre le compteur une fois qu'elle est reçue et rangée : le stock voulu sera alors vraiment en main.`,
    );
  }
  const { error: e2 } = await supabase.from('chaussures_stock_pop_up').upsert(
    (voulus ?? []).map((v) => ({
      pop_up_id: popUpId,
      chaussure_id: v.chaussure_id as string,
      stock_initial: v.stock_initial as number,
      stock_depart: v.stock_initial as number,
      maj_le: new Date().toISOString(),
    })),
  );
  if (e2) throw new Error(e2.message);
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
