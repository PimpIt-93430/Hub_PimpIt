'use server';

import { revalidatePath } from 'next/cache';

import { importerBrevoEtape } from '@/lib/brevo';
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

/** Reprise des contacts Brevo, un paquet de 1 000 à la fois (appelée en boucle par ImportBrevo). */
export async function importerBrevoAction(offset: number) {
  await exigerAdmin();
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw new Error('Position invalide.');
  const supabase = await creerClientSupabaseServeur();
  const etape = await importerBrevoEtape(supabase, offset);
  if (etape.termine) revalidatePath('/mails');
  return etape;
}
