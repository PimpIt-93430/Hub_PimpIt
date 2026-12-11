import { NextResponse, type NextRequest } from 'next/server';

import { exigerAdmin } from '@/lib/roles';
import { echangerCodeAutorisation } from '@/lib/tiktok';

/** Retour de l'autorisation TikTok Shop (Redirect URL de l'app : <url du Hub>/api/tiktok/callback).
 * Échange le `code` contre les jetons (stockés dans tiktok_connexion) puis renvoie vers la page
 * d'analyse. */
export async function GET(request: NextRequest) {
  await exigerAdmin();
  const retour = new URL('/tiktok-shop/analyse', request.url);
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const attendu = request.cookies.get('tiktok_oauth_state')?.value;

  if (!code) {
    retour.searchParams.set('erreur', 'TikTok n’a pas renvoyé de code d’autorisation.');
    return NextResponse.redirect(retour);
  }
  // Le state n'est vérifié que si on l'a posé nous-mêmes (autorisation lancée depuis le Hub) : une
  // autorisation lancée directement depuis le Partner Center arrive sans state.
  if (attendu && state && state !== attendu) {
    retour.searchParams.set('erreur', 'Vérification de sécurité échouée, recommence l’autorisation.');
    return NextResponse.redirect(retour);
  }
  try {
    const vendeur = await echangerCodeAutorisation(code);
    retour.searchParams.set('ok', vendeur ?? '1');
  } catch (e) {
    retour.searchParams.set('erreur', e instanceof Error ? e.message : String(e));
  }
  const res = NextResponse.redirect(retour);
  res.cookies.delete('tiktok_oauth_state');
  return res;
}
