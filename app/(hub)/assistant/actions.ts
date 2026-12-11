'use server';

import { revalidatePath } from 'next/cache';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Décision du propriétaire sur une tâche préparée par l'assistant. Ne déclenche rien d'externe
 * (pas d'envoi) : seul le statut change ; `contenu` peut être corrigé avant de valider. */
export async function deciderTacheAction(
  id: string,
  decision: 'valide' | 'refuse' | 'a_valider',
  modifs?: { contenu?: Record<string, unknown>; note?: string },
) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const maj: Record<string, unknown> = {
    statut: decision,
    decide_le: decision === 'a_valider' ? null : new Date().toISOString(),
    decide_par: decision === 'a_valider' ? null : (user?.id ?? null),
  };
  if (modifs?.contenu) maj.contenu = modifs.contenu;
  if (modifs?.note !== undefined) maj.note = modifs.note || null;
  // .select() : sans lui, un refus RLS passerait sans erreur (cf. mémoire « delete RLS silent »).
  const { data, error } = await supabase.from('agent_taches').update(maj).eq('id', id).select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error('Tâche introuvable ou accès refusé.');
  revalidatePath('/assistant');
}

/** Valide ou refuse plusieurs tâches d'un coup. */
export async function deciderPlusieursAction(ids: string[], decision: 'valide' | 'refuse') {
  await exigerAdmin();
  if (!ids.length) return;
  const supabase = await creerClientSupabaseServeur();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase
    .from('agent_taches')
    .update({ statut: decision, decide_le: new Date().toISOString(), decide_par: user?.id ?? null })
    .in('id', ids)
    .select('id');
  if (error) throw new Error(error.message);
  revalidatePath('/assistant');
}
