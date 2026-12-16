'use server';

import { exigerAdmin } from '@/lib/roles';
import { majRapideTikTok, type EtatMajRapide } from '@/lib/tiktok';

export async function etapeMajTikTokAction(etat: EtatMajRapide | null) {
  await exigerAdmin();
  return majRapideTikTok(etat ?? undefined);
}
