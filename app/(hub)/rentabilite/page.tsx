import Link from 'next/link';

import { dateDuJourFrance, debutJourFrance } from '@/lib/dateFrance';
import { depensesMetaParJour, metaAdsConfigure } from '@/lib/meta-ads';
import { exigerAdmin } from '@/lib/roles';
import { ventesSiteParJour } from '@/lib/shopify';
import { paginerToutesLesLignes } from '@/lib/supabase/pagination';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Rentabilité par jour et par canal (2026-12-16) : ventes (pop-ups, site, TikTok Shop) et dépenses
 * (pub Meta au jour près via l'API Marketing, commissions d'affiliés TikTok) jour par jour. La pub
 * TikTok Ads et Snap, payées par carte, ne sont connues qu'au mois (Qonto) : elles apparaissent dans
 * le bilan de la période, pas dans les lignes du jour. */

const PERIODES = [7, 30, 90];

const jourParis = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const cleJour = (iso: string) => jourParis.format(new Date(iso));

function ajouter(map: Map<string, number>, cle: string, montant: number) {
  map.set(cle, (map.get(cle) ?? 0) + montant);
}

export default async function RentabilitePage({ searchParams }: { searchParams: Promise<{ jours?: string }> }) {
  await exigerAdmin();
  const { jours: joursParam } = await searchParams;
  const nbJours = PERIODES.includes(Number(joursParam)) ? Number(joursParam) : 30;

  // Liste des jours (à Paris), du plus récent au plus ancien — ancrée à midi pour ne jamais sauter
  // ou doubler un jour au changement d'heure.
  const maintenant = new Date();
  const jours: string[] = [];
  for (let i = 0; i < nbJours; i++) jours.push(dateDuJourFrance(new Date(maintenant.getTime() - i * 86_400_000)));
  const premierJour = jours[jours.length - 1];
  const depuis = debutJourFrance(new Date(`${premierJour}T12:00:00Z`)).toISOString();

  const supabase = await creerClientSupabaseServeur();
  const [sumup, especes, tiktok, transactions, { data: pubMois }, site, meta] = await Promise.all([
    paginerToutesLesLignes<{ montant: number; horodatage: string }>((d, f) =>
      supabase.from('ventes_sumup').select('montant, horodatage').eq('statut', 'SUCCESSFUL').gte('horodatage', depuis).range(d, f),
    ),
    paginerToutesLesLignes<{ montant: number; created_at: string }>((d, f) =>
      supabase.from('ventes_especes').select('montant, created_at').eq('statut', 'confirmee').gte('created_at', depuis).range(d, f),
    ),
    paginerToutesLesLignes<{ total: number; cree_le: string }>((d, f) =>
      supabase.from('tiktok_commandes').select('total, cree_le').neq('statut', 'CANCELLED').gte('cree_le', depuis).range(d, f),
    ),
    paginerToutesLesLignes<{ affilies: number; date: string }>((d, f) =>
      supabase.from('tiktok_transactions').select('affilies, date').gte('date', depuis).range(d, f),
    ),
    supabase.from('pub_mensuelle').select('canal, mois, montant').gte('mois', premierJour.slice(0, 7)),
    ventesSiteParJour(depuis).catch((e: Error) => e),
    metaAdsConfigure()
      ? depensesMetaParJour(premierJour, jours[0]).catch((e: Error) => e)
      : Promise.resolve(new Error('Accès Meta pas encore branché (META_ADS_TOKEN / META_AD_ACCOUNT_ID sur Railway).')),
  ]);

  const popUps = new Map<string, number>();
  for (const v of sumup) ajouter(popUps, cleJour(v.horodatage), Number(v.montant) || 0);
  for (const v of especes) ajouter(popUps, cleJour(v.created_at), Number(v.montant) || 0);
  const ventesTikTok = new Map<string, number>();
  for (const c of tiktok) ajouter(ventesTikTok, cleJour(c.cree_le), Number(c.total) || 0);
  const affilies = new Map<string, number>();
  for (const t of transactions) ajouter(affilies, cleJour(t.date), Math.abs(Number(t.affilies) || 0));
  const ventesSite = site instanceof Error ? new Map<string, number>() : site;
  const pubMeta = meta instanceof Error ? new Map<string, number>() : meta;
  const derniereCommandeTikTok = tiktok.reduce((d, c) => (c.cree_le > d ? c.cree_le : d), '');

  const lignes = jours.map((jour) => {
    const p = popUps.get(jour) ?? 0;
    const s = ventesSite.get(jour) ?? 0;
    const t = ventesTikTok.get(jour) ?? 0;
    const m = pubMeta.get(jour) ?? 0;
    const a = affilies.get(jour) ?? 0;
    return { jour, popUps: p, site: s, tiktok: t, ventes: p + s + t, meta: m, affilies: a, resultat: p + s + t - m - a };
  });
  const somme = (k: keyof (typeof lignes)[number]) => lignes.reduce((t, l) => t + (l[k] as number), 0);
  const total = {
    popUps: somme('popUps'),
    site: somme('site'),
    tiktok: somme('tiktok'),
    ventes: somme('ventes'),
    meta: somme('meta'),
    affilies: somme('affilies'),
    resultat: somme('resultat'),
  };

  // Pub payée par carte, connue seulement au mois (Qonto) : mois touchés par la période.
  const moisPeriode = [...new Set(jours.map((j) => j.slice(0, 7)))].sort();
  const pubCarte = (canal: string) =>
    (pubMois ?? []).filter((l) => l.canal === canal && moisPeriode.includes(l.mois)).reduce((t, l) => t + Number(l.montant), 0);
  const pubTikTokCarte = pubCarte('tiktok');
  const pubSnapCarte = pubCarte('snap');

  const eur = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const nomJour = (j: string) =>
    new Date(`${j}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const nomMois = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', timeZone: 'UTC' });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Rentabilité par jour</h1>
          <p className="text-sm text-slate-400">Ventes et dépenses de pub, jour par jour et canal par canal (montants TTC).</p>
        </div>
        <div className="flex gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200">
          {PERIODES.map((p) => (
            <Link
              key={p}
              href={`/rentabilite?jours=${p}`}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${p === nbJours ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-50'}`}
            >
              {p} jours
            </Link>
          ))}
        </div>
      </div>

      {(meta instanceof Error || site instanceof Error) && (
        <div className="mb-4 space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {meta instanceof Error && <p>Pub Meta : {meta.message}</p>}
          {site instanceof Error && <p>Ventes du site : {site.message}</p>}
        </div>
      )}

      <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Carte titre={`Ventes sur ${nbJours} jours`} valeur={eur(total.ventes)} detail={`Pop-ups ${eur(total.popUps)} · Site ${eur(total.site)} · TikTok ${eur(total.tiktok)}`} />
        <Carte titre="Pub Meta (au jour près)" valeur={eur(total.meta)} detail={total.meta > 0 ? `1 € de pub Meta pour ${(total.site / total.meta).toFixed(1)} € de ventes site` : '—'} />
        <Carte
          titre="Pub payée par carte (au mois)"
          valeur={eur(pubTikTokCarte + pubSnapCarte)}
          detail={`TikTok ${eur(pubTikTokCarte)} · Snap ${eur(pubSnapCarte)} — ${moisPeriode.map(nomMois).join(', ')} en entier`}
        />
        <Carte titre="Affiliés TikTok" valeur={eur(total.affilies)} detail="commissions retenues par TikTok" />
      </section>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">Jour</th>
              <th className="px-4 py-3 text-right">Pop-ups</th>
              <th className="px-4 py-3 text-right">Site</th>
              <th className="px-4 py-3 text-right">TikTok Shop</th>
              <th className="px-4 py-3 text-right">Total ventes</th>
              <th className="px-4 py-3 text-right">Pub Meta</th>
              <th className="px-4 py-3 text-right">Affiliés TikTok</th>
              <th className="px-4 py-3 text-right">Ventes − pub</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.jour} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                <td className="px-4 py-2.5 font-medium capitalize text-slate-700">{nomJour(l.jour)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{l.popUps ? eur(l.popUps) : '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{l.site ? eur(l.site) : '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{l.tiktok ? eur(l.tiktok) : '—'}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">{eur(l.ventes)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">{l.meta ? `− ${eur(l.meta)}` : '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">{l.affilies ? `− ${eur(l.affilies)}` : '—'}</td>
                <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${l.resultat >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {eur(l.resultat)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
              <td className="px-4 py-3">Total</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.popUps)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.site)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.tiktok)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.ventes)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.meta)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.affilies)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.resultat)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="mt-3 text-xs text-slate-400">
        « Ventes − pub » ne retire que la pub Meta et les affiliés TikTok (connus au jour près) — pas encore le coût des
        produits, les frais TikTok ni la pub payée par carte (TikTok, Snap), visible au mois ci-dessus. TikTok Shop :
        commandes non annulées, importées jusqu&apos;au{' '}
        {derniereCommandeTikTok ? new Date(derniereCommandeTikTok).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '—'} (import
        depuis TikTok — Analyse).
      </p>
    </div>
  );
}

function Carte({ titre, valeur, detail }: { titre: string; valeur: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{titre}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{valeur}</p>
      <p className="mt-1 text-xs text-slate-500">{detail}</p>
    </div>
  );
}
