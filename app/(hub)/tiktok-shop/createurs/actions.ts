'use server';

import { revalidatePath } from 'next/cache';

import { exigerAdmin } from '@/lib/roles';
import { chercherCreateurs, preparerInvitations, testerApiAffilie, type FiltresCreateurs } from '@/lib/tiktok-affilie';

export async function testerApiAction(region: string) {
  await exigerAdmin();
  return testerApiAffilie(region);
}

export async function chercherCreateursAction(f: FiltresCreateurs) {
  await exigerAdmin();
  const r = await chercherCreateurs(f);
  revalidatePath('/tiktok-shop/createurs');
  return r;
}

/** Prépare des invitations « à valider » (rien n'est envoyé à TikTok). */
export async function preparerInvitationsAction(region: string, nb: number) {
  await exigerAdmin();
  const n = await preparerInvitations(region, nb);
  revalidatePath('/assistant');
  return n;
}
