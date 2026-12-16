import { NextResponse, type NextRequest } from 'next/server';

import { exigerAdmin } from '@/lib/roles';
import { echangerCodeTikTokAds } from '@/lib/tiktok-ads';

/** Retour de l'autorisation TikTok Ads (Advertiser redirect URL de l'app : <url du Hub>/api/tiktok-ads/callback). */
export async function GET(request: NextRequest) {
  await exigerAdmin();
  const retour = new URL('/rentabilite', request.url);
  const code = request.nextUrl.searchParams.get('auth_code') ?? request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const attendu = request.cookies.get('tiktok_ads_state')?.value;
  if (!code) {
    retour.searchParams.set('erreur', 'TikTok Ads n’a pas renvoyé de code d’autorisation.');
    return NextResponse.redirect(retour);
  }
  if (attendu && state && state !== attendu) {
    retour.searchParams.set('erreur', 'Vérification de sécurité échouée, recommence la connexion TikTok Ads.');
    return NextResponse.redirect(retour);
  }
  try {
    const n = await echangerCodeTikTokAds(code);
    retour.searchParams.set('ok', `TikTok Ads connecté (${n} compte${n > 1 ? 's' : ''} pub).`);
  } catch (e) {
    retour.searchParams.set('erreur', e instanceof Error ? e.message : String(e));
  }
  const res = NextResponse.redirect(retour);
  res.cookies.delete('tiktok_ads_state');
  return res;
}
