import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Socle de « l'assistant qui fait tout » (objectif du propriétaire, 2026-12-11 ; migration 0150).
 * Tout ce que l'assistant prépare devient une tâche « à valider » (page Hub /assistant). Valider ne
 * déclenche encore rien d'externe : les exécuteurs (envoi d'invitation, de mail…) seront branchés
 * type par type, chacun derrière son propre interrupteur. */

import type { NouvelleTache, StatutTache, TacheAgent } from '@/lib/agent-types';
export type { NouvelleTache, StatutTache, TacheAgent } from '@/lib/agent-types';
export { TYPES_TACHES } from '@/lib/agent-types';

/** Ajoute des propositions ; celles dont la cle_unique existe déjà sont ignorées. */
export async function proposerTaches(taches: NouvelleTache[]): Promise<number> {
  if (!taches.length) return 0;
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('agent_taches')
    .upsert(
      taches.map((t) => ({
        type: t.type,
        titre: t.titre,
        resume: t.resume ?? null,
        contenu: t.contenu ?? {},
        priorite: t.priorite ?? 0,
        source: t.source ?? null,
        cle_unique: t.cle_unique ?? null,
      })),
      { onConflict: 'cle_unique', ignoreDuplicates: true },
    )
    .select('id');
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

export async function listerTaches(statuts: StatutTache[], limite = 200): Promise<TacheAgent[]> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('agent_taches')
    .select('*')
    .in('statut', statuts)
    .order('priorite', { ascending: false })
    .order('cree_le', { ascending: false })
    .limit(limite);
  if (error) throw new Error(error.message);
  return (data ?? []) as TacheAgent[];
}

export async function compterParStatut(): Promise<Record<string, number>> {
  const supabase = await creerClientSupabaseServeur();
  const statuts: StatutTache[] = ['a_valider', 'valide', 'refuse', 'fait', 'erreur'];
  const res = await Promise.all(
    statuts.map((s) => supabase.from('agent_taches').select('id', { count: 'exact', head: true }).eq('statut', s)),
  );
  return Object.fromEntries(statuts.map((s, i) => [s, res[i].count ?? 0]));
}
