import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';

import { traiterFile } from '@/lib/mails';
import { enTantQueRobot } from '@/lib/supabase/robot';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

async function envoyerBienvenueMaintenant(email: string) {
  await enTantQueRobot(async () => traiterFile(await creerClientSupabaseServeur(), 1, { email, modele: 'bienvenue' }));
}

/** Inscription aux mails depuis le pop-up du site (2026-12-11, remplace Brevo). Public : n'appelle
 * que la fonction SQL mail_inscrire (migration 0153), qui valide l'adresse, limite par IP et met en
 * file le mail de bienvenue + les relances. Aucun mail ne part tant que MAILS_ACTIFS n'est pas activé. */

// Domaine principal de la boutique : pimp-it.store (vérifié le 2026-12-18), myshopify : pimpmycrocs.
const ORIGINES = [
  'https://pimp-it.store',
  'https://www.pimp-it.store',
  'https://pimpmycrocs.myshopify.com',
  'https://pimpitstore.com',
  'https://www.pimpitstore.com',
];

function cors(req: NextRequest) {
  const o = req.headers.get('origin') ?? '';
  return {
    'access-control-allow-origin': ORIGINES.includes(o) || /^https:\/\/[a-z0-9-]+\.(pimp-it\.store|pimpitstore\.com)$/.test(o) ? o : ORIGINES[0],
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'origin',
  };
}

export function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(req) });
}

export async function POST(req: NextRequest) {
  const h = cors(req);
  const corps = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  // Pot de miel : un robot remplit le champ caché « site » ; on lui répond « ok » sans rien faire.
  if (!corps || corps.site) return NextResponse.json({ ok: true }, { headers: h });
  const email = String(corps.email ?? '').trim();
  if (!email || email.length > 254) return NextResponse.json({ ok: false, erreur: 'Adresse invalide' }, { status: 400, headers: h });

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null;
  const { data, error } = await supabase.rpc('mail_inscrire', {
    p_email: email,
    p_prenom: corps.prenom ? String(corps.prenom) : null,
    p_langue: corps.langue ? String(corps.langue) : 'fr',
    p_pays: corps.pays ? String(corps.pays) : null,
    p_source: corps.source ? String(corps.source) : 'popup-site',
    p_consentement: corps.consentement ? String(corps.consentement) : null,
    p_ip: ip,
  });
  if (error) return NextResponse.json({ ok: false, erreur: 'Erreur, réessaie plus tard' }, { status: 500, headers: h });
  if (!data) return NextResponse.json({ ok: false, erreur: 'Adresse invalide' }, { status: 400, headers: h });
  // Le mail de bienvenue (code -10 %) part tout de suite, sans attendre la tâche des 15 min. Lancé
  // en arrière-plan : la personne a sa réponse sans attendre l'envoi. En cas d'échec, la tâche
  // planifiée le rattrapera.
  envoyerBienvenueMaintenant(email.toLowerCase()).catch(() => {});
  return NextResponse.json({ ok: true }, { headers: h });
}
