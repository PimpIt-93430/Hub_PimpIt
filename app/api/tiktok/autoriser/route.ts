import { randomBytes } from 'node:crypto';

import { NextResponse } from 'next/server';

import { exigerAdmin } from '@/lib/roles';

/** Démarre l'autorisation TikTok Shop : redirige l'admin vers la page d'autorisation TikTok, qui
 * renverra sur /api/tiktok/callback avec un `code`. Lien d'autorisation : celui du Partner Center
 * (App > Authorization) dans TIKTOK_AUTH_URL, sinon construit depuis TIKTOK_SERVICE_ID. Un `state`
 * aléatoire en cookie protège le retour contre une requête forgée. */
export async function GET() {
  await exigerAdmin();
  const base =
    process.env.TIKTOK_AUTH_URL ||
    (process.env.TIKTOK_SERVICE_ID
      ? `https://services.tiktokshop.com/open/authorize?service_id=${encodeURIComponent(process.env.TIKTOK_SERVICE_ID)}`
      : null);
  if (!base) {
    return NextResponse.json(
      {
        erreur:
          "Lien d'autorisation TikTok manquant : copie le lien « Authorization link » de l'app dans le Partner Center et ajoute TIKTOK_AUTH_URL=<lien> dans .env.local (ou TIKTOK_SERVICE_ID=<service id>).",
      },
      { status: 400 },
    );
  }
  const state = randomBytes(16).toString('hex');
  const url = new URL(base);
  url.searchParams.set('state', state);
  const res = NextResponse.redirect(url.toString());
  res.cookies.set('tiktok_oauth_state', state, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600, path: '/' });
  return res;
}
