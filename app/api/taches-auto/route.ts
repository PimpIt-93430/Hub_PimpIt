import { timingSafeEqual } from 'node:crypto';

import { NextResponse, type NextRequest } from 'next/server';

import { traiterFile } from '@/lib/mails';
import { detecterPaniers } from '@/lib/paniers';
import { enTantQueRobot } from '@/lib/supabase/robot';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { importerHistorique, type EtatImportTikTok } from '@/lib/tiktok';

/** Tâches planifiées du Hub (2026-12-11). Appelée par un cron (service cron Railway ou cron-job.org) :
 *   POST /api/taches-auto?quoi=tiktok   → mise à jour de l'historique TikTok + pub Qonto (chaque nuit)
 *   POST /api/taches-auto?quoi=mails    → repère les paniers abandonnés puis traite la file des mails (toutes les 15 min)
 * avec l'en-tête « Authorization: Bearer <CRON_SECRET> ». Sans CRON_SECRET configuré : refus. */

export const maxDuration = 300;

function autorise(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const recu = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!secret || secret.length < 20 || !recu) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(recu);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!autorise(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const quoi = req.nextUrl.searchParams.get('quoi');
  try {
    if (quoi === 'mails') {
      const r = await enTantQueRobot(async () => {
        const supabase = await creerClientSupabaseServeur();
        // Un souci côté Shopify (droit read_customers manquant…) ne bloque pas l'envoi des autres mails.
        const paniers = await detecterPaniers(supabase).catch((e: unknown) => ({ erreur: e instanceof Error ? e.message : String(e) }));
        return { paniers, bilan: await traiterFile(supabase) };
      });
      return NextResponse.json({ ok: true, ...r });
    }
    if (quoi === 'tiktok') {
      // Mêmes étapes que le bouton « Mettre à jour l'historique », enchaînées dans un budget de 4 min 30.
      const journal = await enTantQueRobot(async () => {
        const lignes: string[] = [];
        const fin = Date.now() + 270_000;
        let etat: EtatImportTikTok | undefined;
        for (let i = 0; i < 400 && Date.now() < fin; i++) {
          const r = await importerHistorique(etat);
          lignes.push(r.message);
          if (r.termine) return { termine: true, lignes };
          etat = r.etat;
        }
        return { termine: false, lignes };
      });
      return NextResponse.json({ ok: true, ...journal });
    }
    return NextResponse.json({ ok: false, erreur: 'quoi = tiktok | mails' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, erreur: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
