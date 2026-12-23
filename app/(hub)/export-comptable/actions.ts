'use server';

import { revalidatePath } from 'next/cache';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Bascule "exclure les heures du dimanche" pour une personne, directement depuis le calendrier
 * comptable (cf. retour utilisateur : "il faut pouvoir cocher une case pour chaque travailleur") —
 * même champ que l'onglet Contrat de la fiche employé (informations_rh.exclure_heures_dimanche),
 * upsert partiel (ne touche à aucun autre champ RH de la personne). */
export async function definirExclusionDimanche(profileId: string, valeur: boolean) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase
    .from('informations_rh')
    .upsert({ profile_id: profileId, exclure_heures_dimanche: valeur, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' });
  if (error) throw new Error(error.message);
  revalidatePath('/export-comptable');
  revalidatePath('/equipe');
}

export type CleEtatExport = 'resume' | 'calendrier' | 'absences' | 'valides';
export type EtatsExport = Partial<Record<CleEtatExport, { valeur: unknown; updated_at: string }>>;

/** État partagé de l'export d'un mois (cf. demande du 2026-12-23 : « quand on fait une modif faudrait
 * que ça fasse pour tout le monde ») — table export_comptable_etats, réservée aux admins (RLS). */
export async function lireEtatsExport(mois: string): Promise<EtatsExport> {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('export_comptable_etats')
    .select('cle, valeur, updated_at')
    .eq('mois', mois);
  if (error) throw new Error(error.message);
  const etats: EtatsExport = {};
  for (const ligne of data ?? []) {
    etats[ligne.cle as CleEtatExport] = { valeur: ligne.valeur, updated_at: ligne.updated_at as string };
  }
  return etats;
}

export async function enregistrerEtatExport(mois: string, cle: CleEtatExport, valeur: unknown): Promise<string> {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const updatedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from('export_comptable_etats')
    .upsert({ mois, cle, valeur, updated_at: updatedAt, updated_by: user?.id ?? null }, { onConflict: 'mois,cle' })
    .select('updated_at');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error('Enregistrement refusé (droits admin ?)');
  return data[0].updated_at as string;
}
