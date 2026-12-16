import { randomBytes } from 'node:crypto';

import { NextResponse, type NextRequest } from 'next/server';

import { exigerAdmin } from '@/lib/roles';
import { tiktokAdsConfigure, urlAutorisationTikTokAds } from '@/lib/tiktok-ads';

/** Lance l'autorisation TikTok Ads (compte pub → app « Hub Lecture Pubs »). */
export async function GET(request: NextRequest) {
  await exigerAdmin();
  if (!tiktokAdsConfigure()) {
    const retour = new URL('/rentabilite', request.url);
    retour.searchParams.set('erreur', 'TIKTOK_ADS_APP_ID / TIKTOK_ADS_SECRET manquants sur Railway.');
    return NextResponse.redirect(retour);
  }
  const state = randomBytes(16).toString('hex');
  const redirectUri = new URL('/api/tiktok-ads/callback', request.url).toString();
  const res = NextResponse.redirect(urlAutorisationTikTokAds(redirectUri, state));
  res.cookies.set('tiktok_ads_state', state, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 900, path: '/' });
  return res;
}
