'use server';

import { revalidatePath } from 'next/cache';

import { traiterFile } from '@/lib/mails';
import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Traite la file à la main (en attendant la tâche planifiée). Sans MAILS_ACTIFS=true : simulation. */
export async function traiterFileAction() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const bilan = await traiterFile(supabase);
  revalidatePath('/mails');
  return bilan;
}
