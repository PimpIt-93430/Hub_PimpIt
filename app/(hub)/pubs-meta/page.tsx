import Link from 'next/link';

import { dateDuJourFrance, debutJourIsoFrance } from '@/lib/dateFrance';
import { pastille, REGLAGES_DEFAUT, type Reglages } from '@/lib/meta-conseils';
import { arbreMeta, joursMeta, type CampagneMeta, type JourMeta } from '@/lib/meta-pubs';
import { exigerAdmin } from '@/lib/roles';
import { ventesSiteParJour, type JourSite } from '@/lib/shopify';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { budgetTexte, CellulesStats, ENTETES_STATS, eur, nombre, Pastille, StatutBadge } from './format';

/** Analyse > Pubs Meta (2026-12-18, « voir les pubs, faire une analyse ») : les chiffres Meta de la
 * période, comparés aux vraies ventes du site (Shopify), et l'arbre campagne → ensemble → pub avec
 * une pastille par ligne. Lecture seule : les budgets se changent dans Tâches quotidiennes >
 * Optimiser les pubs Meta (/pubs-meta/optimiser). */

const PERIODES = [7, 14, 30];

export default async function PubsMetaPage({ searchParams }: { searchParams: Promise<{ jours?: string }> }) {
  await exigerAdmin();
  const { jours: joursParam } = await searchParams;
  const nbJours = PERIODES.includes(Number(joursParam)) ? Number(joursParam) : 7;

  // Mêmes jours que Meta (« last_Nd ») : hier et les N-1 jours d'avant, aujourd'hui exclu.
  const jours: string[] = [];
  for (let i = nbJours; i >= 1; i--) jours.push(dateDuJourFrance(new Date(Date.now() - i * 86_400_000)));

  const supabase = await creerClientSupabaseServeur();
  const [arbre, parJour, site, { data: reglagesLigne }] = await Promise.all([
    arbreMeta(nbJours).catch((e: Error) => e),
    joursMeta(nbJours).catch((e: Error) => e),
    ventesSiteParJour(debutJourIsoFrance(jours[0]).toISOString()).catch((e: Error) => e),
    supabase.from('meta_pub_reglages').select('roas_bas, roas_haut, pas_pct, depense_min_pause').maybeSingle(),
  ]);
  const reglages: Reglages = reglagesLigne
    ? { roas_bas: Number(reglagesLigne.roas_bas), roas_haut: Number(reglagesLigne.roas_haut), pas_pct: Number(reglagesLigne.pas_pct), depense_min_pause: Number(reglagesLigne.depense_min_pause) }
    : REGLAGES_DEFAUT;

  const erreurMeta = arbre instanceof Error ? arbre.message : parJour instanceof Error ? parJour.message : null;
  const campagnes: CampagneMeta[] = arbre instanceof Error ? [] : arbre;
  const joursMetaListe: JourMeta[] = parJour instanceof Error ? [] : parJour;
  const ventesSite: Map<string, JourSite> = site instanceof Error ? new Map() : site;

  const total = campagnes.reduce(
    (t, c) => ({ depense: t.depense + c.stats.depense, achats: t.achats + c.stats.achats, ca: t.ca + c.stats.ca }),
    { depense: 0, achats: 0, ca: 0 },
  );
  const siteTotal = jours.reduce((t, j) => ({ ventes: t.ventes + (ventesSite.get(j)?.ventes ?? 0), commandes: t.commandes + (ventesSite.get(j)?.commandes ?? 0) }), {
    ventes: 0,
    commandes: 0,
  });
  const roasMeta = total.depense ? total.ca / total.depense : 0;
  const roasReel = total.depense ? siteTotal.ventes / total.depense : 0;
  const parJourMap = new Map(joursMetaListe.map((j) => [j.jour, j]));
  const maxJour = Math.max(1, ...jours.map((j) => Math.max(parJourMap.get(j)?.ca ?? 0, ventesSite.get(j)?.ventes ?? 0)));
  const nomJour = (j: string) =>
    new Date(`${j}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Pubs Meta</h1>
          <p className="text-sm text-slate-400">
            Facebook et Instagram sur les {nbJours} derniers jours (hier compris). Chiffres Meta mis à jour toutes les 5 minutes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200">
            {PERIODES.map((p) => (
              <Link
                key={p}
                href={`/pubs-meta?jours=${p}`}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${p === nbJours ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-50'}`}
              >
                {p} jours
              </Link>
            ))}
          </div>
          <Link href="/pubs-meta/optimiser" className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500">
            Optimiser les budgets →
          </Link>
        </div>
      </div>

      {(erreurMeta || site instanceof Error) && (
        <div className="mb-4 space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {erreurMeta && <p>Meta : {erreurMeta}</p>}
          {site instanceof Error && <p>Ventes du site (Shopify) : {site.message}</p>}
        </div>
      )}

      <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tuile titre="Dépense Meta" valeur={eur(total.depense)} sous={`${eur(total.depense / nbJours)} par jour`} />
        <Tuile titre="Achats (Meta)" valeur={nombre(total.achats, 0)} sous={`${total.achats ? eur(total.depense / total.achats, 1) : '—'} par achat`} />
        <Tuile titre="CA annoncé par Meta" valeur={eur(total.ca)} sous={`ROAS Meta ${nombre(roasMeta)}`} />
        <Tuile
          titre="Ventes réelles du site"
          valeur={eur(siteTotal.ventes)}
          sous={`${siteTotal.commandes} commandes Shopify (sans TikTok)`}
        />
        <Tuile
          titre="ROAS réel"
          valeur={nombre(roasReel)}
          sous="Toutes les ventes du site ÷ pub Meta"
          fort
          couleur={roasReel >= reglages.roas_haut ? 'text-emerald-600' : roasReel >= reglages.roas_bas ? 'text-amber-600' : 'text-red-600'}
        />
      </section>
      <p className="-mt-4 mb-6 text-xs text-slate-400">
        Meta compte une vente quand la personne a cliqué sur une pub (7 jours) ou l&apos;a vue (1 jour). Le ROAS réel compte toutes les ventes du site,
        y compris celles qui ne viennent pas de la pub : la vérité est entre les deux.
      </p>

      <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-800">Jour par jour</h2>
        <div className="mb-2 flex flex-wrap gap-4 text-xs text-slate-500">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-400" /> Dépense Meta</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-blue-500" /> CA annoncé par Meta</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Ventes réelles du site</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <tbody>
              {[...jours].reverse().map((j) => {
                const m = parJourMap.get(j);
                const v = ventesSite.get(j)?.ventes ?? 0;
                const r = m && m.depense ? m.ca / m.depense : 0;
                return (
                  <tr key={j} className="border-t border-slate-100">
                    <td className="w-24 py-1.5 pr-2 text-slate-500">{nomJour(j)}</td>
                    <td className="py-1.5">
                      <div className="space-y-0.5">
                        <div className="h-1.5 rounded-full bg-slate-400" style={{ width: `${((m?.depense ?? 0) / maxJour) * 100}%` }} />
                        <div className="h-1.5 rounded-full bg-blue-500" style={{ width: `${((m?.ca ?? 0) / maxJour) * 100}%` }} />
                        <div className="h-1.5 rounded-full bg-emerald-500" style={{ width: `${(v / maxJour) * 100}%` }} />
                      </div>
                    </td>
                    <td className="w-20 px-2 text-right text-slate-500">{eur(m?.depense ?? 0)}</td>
                    <td className="w-20 px-2 text-right text-blue-600">{eur(m?.ca ?? 0)}</td>
                    <td className="w-20 px-2 text-right text-emerald-600">{eur(v)}</td>
                    <td className="w-16 px-2 text-right font-semibold">{m?.depense ? nombre(r) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-800">Campagnes, ensembles et pubs</h2>
          <p className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span className="flex items-center gap-1.5"><Pastille couleur="vert" /> ROAS ≥ {nombre(reglages.roas_haut)}</span>
            <span className="flex items-center gap-1.5"><Pastille couleur="orange" /> entre {nombre(reglages.roas_bas)} et {nombre(reglages.roas_haut)}</span>
            <span className="flex items-center gap-1.5"><Pastille couleur="rouge" /> sous {nombre(reglages.roas_bas)} ou sans vente</span>
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm tabular-nums">
            <thead className="text-xs uppercase text-slate-400">
              <tr>
                <th className="px-2 py-2 text-left">Nom</th>
                <th className="px-2 py-2 text-right">Budget</th>
                {ENTETES_STATS.map((h) => (
                  <th key={h} className="px-2 py-2 text-right">{h}</th>
                ))}
              </tr>
            </thead>
            {campagnes.map((c) => (
              <tbody key={c.id} className="border-t-4 border-slate-100">
                <tr className="bg-slate-50 font-semibold text-slate-900">
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-2">
                      <Pastille couleur={pastille(c.stats, reglages)} />
                      <span>{c.nom}</span>
                      <StatutBadge effectif={c.effectif} />
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right">{c.budgetCentimes ? budgetTexte(c.budgetCentimes) : <span className="text-xs font-normal text-slate-400">par ensemble</span>}</td>
                  <CellulesStats s={c.stats} />
                </tr>
                {c.ensembles.map((e) => (
                  <LigneEnsemble key={e.id} e={e} reglages={reglages} />
                ))}
              </tbody>
            ))}
          </table>
          {!erreurMeta && campagnes.length === 0 && <p className="py-6 text-center text-sm text-slate-400">Aucune campagne active sur la période.</p>}
        </div>
      </section>
    </div>
  );
}

function Tuile({ titre, valeur, sous, fort, couleur }: { titre: string; valeur: string; sous: string; fort?: boolean; couleur?: string }) {
  return (
    <div className={`rounded-2xl border p-4 ${fort ? 'border-slate-900 bg-white ring-1 ring-slate-900' : 'border-slate-200 bg-white'}`}>
      <p className="text-xs font-semibold uppercase text-slate-400">{titre}</p>
      <p className={`text-2xl font-bold tabular-nums ${couleur ?? 'text-slate-900'}`}>{valeur}</p>
      <p className="text-xs text-slate-500">{sous}</p>
    </div>
  );
}

function LigneEnsemble({ e, reglages }: { e: CampagneMeta['ensembles'][number]; reglages: Reglages }) {
  return (
    <>
      <tr className="border-t border-slate-100">
        <td className="py-2 pl-6 pr-2">
          <div className="flex items-center gap-2">
            <Pastille couleur={pastille(e.stats, reglages)} />
            <span className="font-medium text-slate-800">{e.nom}</span>
            {e.effectif !== 'ACTIVE' && <StatutBadge effectif={e.effectif} />}
          </div>
        </td>
        <td className="px-2 py-2 text-right">{budgetTexte(e.budgetCentimes)}</td>
        <CellulesStats s={e.stats} />
      </tr>
      {e.pubs.map((p) => (
        <tr key={p.id} className="border-t border-slate-50 text-slate-600">
          <td className="py-1.5 pl-12 pr-2">
            <div className="flex items-center gap-2">
              <Pastille couleur={pastille(p.stats, reglages)} />
              {p.miniature ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.miniature} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
              ) : (
                <span className="h-9 w-9 shrink-0 rounded bg-slate-100" />
              )}
              <span className="text-xs">{p.nom}</span>
              {p.effectif !== 'ACTIVE' && <StatutBadge effectif={p.effectif} />}
            </div>
          </td>
          <td className="px-2 py-1.5" />
          <CellulesStats s={p.stats} />
        </tr>
      ))}
    </>
  );
}
