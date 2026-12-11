import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';

/** Désinscription « en un clic » (RFC 8058, exigée par Gmail et Yahoo pour les envois en nombre) :
 * la messagerie envoie un POST sur l'adresse de l'en-tête List-Unsubscribe. Un GET renvoie vers la
 * page /desinscription, qui demande confirmation. */
export async function POST(req: NextRequest) {
  const jeton = req.nextUrl.searchParams.get('jeton') ?? '';
  if (/^[0-9a-f-]{36}$/i.test(jeton)) {
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    });
    await supabase.rpc('mail_desinscrire', { p_jeton: jeton });
  }
  return new NextResponse(null, { status: 200 });
}

export function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  url.pathname = '/desinscription';
  return NextResponse.redirect(url);
}
