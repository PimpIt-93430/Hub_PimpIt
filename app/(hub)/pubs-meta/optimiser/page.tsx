import Link from 'next/link';

import { calculerConseils, JOURS_APPRENTISSAGE, REGLAGES_DEFAUT, type Reglages } from '@/lib/meta-conseils';
import { arbreMeta, statsParNiveau } from '@/lib/meta-pubs';
import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import OptimiserClient, { type LigneHistorique } from './OptimiserClient';

/** Tâches quotidiennes > Optimiser les pubs Meta (2026-12-18, « voir les pubs, faire une analyse
 * et ensuite affecter des nouveaux budgets ») : les conseils du jour, les budgets et statuts à
 * modifier à la main, les seuils, et l'historique avec annulation. Rien ne part chez Meta sans un
 * clic de confirmation. L'analyse détaillée est dans Analyse > Pubs Meta (/pubs-meta). */
export default async function OptimiserPubsPage() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const depuisApprentissage = new Date(Date.now() - JOURS_APPRENTISSAGE * 86_400_000).toISOString();
  const [arbre, ensembles30, pubs30, { data: reglagesLigne }, { data: historique }, { data: recents }] = await Promise.all([
    arbreMeta(7).catch((e: Error) => e),
    statsParNiveau('adset', 30).catch(() => new Map()),
    statsParNiveau('ad', 30).catch(() => new Map()),
    supabase.from('meta_pub_reglages').select('roas_bas, roas_haut, pas_pct, depense_min_pause').maybeSingle(),
    supabase
      .from('meta_pub_historique')
      .select('id, objet_id, objet_type, objet_nom, champ, avant, apres, raison, fait_le, annule_le, profiles:fait_par(nom_complet)')
      .order('fait_le', { ascending: false })
      .limit(40),
    supabase.from('meta_pub_historique').select('objet_id').eq('champ', 'budget').is('annule_le', null).gte('fait_le', depuisApprentissage),
  ]);
  const reglages: Reglages = reglagesLigne
    ? { roas_bas: Number(reglagesLigne.roas_bas), roas_haut: Number(reglagesLigne.roas_haut), pas_pct: Number(reglagesLigne.pas_pct), depense_min_pause: Number(reglagesLigne.depense_min_pause) }
    : REGLAGES_DEFAUT;
  const campagnes = arbre instanceof Error ? [] : arbre;
  const budgetsRecents = new Set((recents ?? []).map((l) => l.objet_id as string));
  const conseils = calculerConseils(campagnes, ensembles30, pubs30, reglages, budgetsRecents);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Optimiser les pubs Meta</h1>
          <p className="text-sm text-slate-400">
            Les conseils du jour à partir des 7 derniers jours, puis les budgets à régler. Rien n&apos;est envoyé à Meta sans ta confirmation.
          </p>
        </div>
        <Link href="/pubs-meta" className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50">
          Voir l&apos;analyse détaillée
        </Link>
      </div>
      {arbre instanceof Error && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Meta : {arbre.message}</div>
      )}
      <OptimiserClient
        campagnes={campagnes}
        conseils={conseils}
        nbEnApprentissage={budgetsRecents.size}
        reglages={reglages}
        historique={(historique ?? []) as unknown as LigneHistorique[]}
      />
    </div>
  );
}
