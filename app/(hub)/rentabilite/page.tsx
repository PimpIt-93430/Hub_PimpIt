import Link from 'next/link';

import { calculerBenefices, COUT, type Chiffres } from '@/lib/benefice';
import { dateDuJourFrance } from '@/lib/dateFrance';
import { exigerAdmin } from '@/lib/roles';

import ActualiserTikTok from './ActualiserTikTok';

/** Bénéfice par jour — site et TikTok Shop (2026-12-16, « je veux savoir aujourd'hui j'ai gagné X »).
 * Calcul dans lib/benefice.ts (partagé avec l'accueil). Détail ligne par ligne pour aujourd'hui et
 * pour toute la période (« dans les gains semaine il n'y a pas le GMV ni les produits »). */

const PERIODES = [7, 30, 90];

export default async function RentabilitePage({ searchParams }: { searchParams: Promise<{ jours?: string; ok?: string; erreur?: string }> }) {
  await exigerAdmin();
  const { jours: joursParam, ok, erreur } = await searchParams;
  const nbJours = PERIODES.includes(Number(joursParam)) ? Number(joursParam) : 7;

  const maintenant = new Date();
  const jours: string[] = [];
  for (let i = 0; i < nbJours; i++) jours.push(dateDuJourFrance(new Date(maintenant.getTime() - i * 86_400_000)));

  const { lignes, total, erreurs, derniereCommandeTikTok, tiktokAdsBranche } = await calculerBenefices(jours);
  const jourJ = lignes[0].chiffres;

  const eur = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const nomJour = (j: string) =>
    new Date(`${j}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const couleur = (n: number) => (n >= 0 ? 'text-emerald-700' : 'text-red-700');
  const periode = `${nbJours} jours`;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Bénéfice par jour</h1>
          <p className="text-sm text-slate-400">
            Site + TikTok Shop, après produits, envois, frais et pub Meta — sans pop-ups ni charges fixes. Gains en HT.
          </p>
          <div className="mt-1">
            <ActualiserTikTok />
          </div>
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

      {ok && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{ok}</div>}
      {!tiktokAdsBranche && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          <span>La pub TikTok Ads (GMV Max) n&apos;est pas encore comptée : connecte le compte pub une fois l&apos;app validée par TikTok.</span>
          <a href="/api/tiktok-ads/connecter" className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-700">
            Connecter TikTok Ads
          </a>
        </div>
      )}
      {(erreur || erreurs.meta || erreurs.site || erreurs.tiktok || erreurs.tiktokAds) && (
        <div className="mb-4 space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {erreurs.meta && <p>Pub Meta : {erreurs.meta}</p>}
          {erreurs.site && <p>Ventes du site : {erreurs.site}</p>}
          {erreurs.tiktok && <p>TikTok : {erreurs.tiktok}</p>}
          {erreurs.tiktokAds && <p>Pub TikTok Ads : {erreurs.tiktokAds}</p>}
          {erreur && <p>{erreur}</p>}
        </div>
      )}

      <section className="mb-6 grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl bg-slate-900 p-6 text-white">
          <p className="text-sm text-slate-300">Aujourd&apos;hui, tu as gagné (HT)</p>
          <p className={`mt-1 text-4xl font-bold tabular-nums ${jourJ.benefice >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {eur(jourJ.benefice)}
          </p>
          <p className="mt-2 text-sm text-slate-300">
            pour {eur(jourJ.siteVentes + jourJ.tkVentes)} de ventes TTC (site {eur(jourJ.siteVentes)} · TikTok {eur(jourJ.tkVentes)})
          </p>
          <div className="mt-5 border-t border-slate-700 pt-4">
            <p className="text-sm text-slate-300">Sur {periode}</p>
            <p className={`text-2xl font-bold tabular-nums ${total.benefice >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{eur(total.benefice)}</p>
            <p className="text-sm text-slate-300">pour {eur(total.siteVentes + total.tkVentes)} de ventes TTC</p>
          </div>
        </div>
        <Detail
          titre="Site (Shopify)"
          periode={periode}
          lignes={[
            ['Ventes TTC', (c) => c.siteVentes, 'info'],
            ['Commandes', (c) => c.siteCommandes, 'nombre'],
            ['Ventes HT', (c) => c.siteHT],
            ['Frais de paiement (≈)', (c) => -c.siteFraisPaiement],
            ["Produits (pin's, clogs…)", (c) => -c.siteProduits],
            ['Emballage', (c) => -c.siteEmballage],
            ['Envois', (c) => -c.siteEnvoi],
            ['Pub Meta', (c) => -c.meta],
          ]}
          gain={(c) => c.gainSite}
          jour={jourJ}
          total={total}
          eur={eur}
        />
        <Detail
          titre="TikTok Shop"
          periode={periode}
          lignes={[
            ['GMV (payé par les clients)', (c) => c.tkVentes, 'info'],
            ['Commandes', (c) => c.tkCommandes, 'nombre'],
            ['Versé par TikTok', (c) => c.tkEncaisse],
            ['TVA à reverser', (c) => -c.tkTva],
            ["Produits (pin's, clogs…)", (c) => -c.tkProduits],
            ['Emballage', (c) => -c.tkEmballage],
            ['Envois', (c) => -c.tkEnvoi],
            ['Pub TikTok Ads (GMV Max)', (c) => -c.tkPub],
          ]}
          gain={(c) => c.gainTikTok}
          jour={jourJ}
          total={total}
          eur={eur}
        />
      </section>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">Jour</th>
              <th className="px-4 py-3 text-right">Ventes site</th>
              <th className="px-4 py-3 text-right">Produits + envois site</th>
              <th className="px-4 py-3 text-right">Pub Meta</th>
              <th className="px-4 py-3 text-right">Gain site HT</th>
              <th className="px-4 py-3 text-right">GMV TikTok</th>
              <th className="px-4 py-3 text-right">Produits + envois TikTok</th>
              <th className="px-4 py-3 text-right">Pub TikTok</th>
              <th className="px-4 py-3 text-right">Gain TikTok HT</th>
              <th className="px-4 py-3 text-right">Bénéfice HT</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map(({ jour, tkEstime, chiffres: l }) => (
              <tr key={jour} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                <td className="px-4 py-2.5 font-medium capitalize text-slate-700">{nomJour(jour)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{eur(l.siteVentes)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">− {eur(l.siteProduits + l.siteEmballage + l.siteEnvoi)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">{l.meta ? `− ${eur(l.meta)}` : '—'}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${couleur(l.gainSite)}`}>{eur(l.gainSite)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{eur(l.tkVentes)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">− {eur(l.tkProduits + l.tkEmballage + l.tkEnvoi)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">{l.tkPub ? `− ${eur(l.tkPub)}` : '—'}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${couleur(l.gainTikTok)}`}>
                  {eur(l.gainTikTok)}
                  {tkEstime && <span className="text-slate-300"> *</span>}
                </td>
                <td className={`px-4 py-2.5 text-right font-bold tabular-nums ${couleur(l.benefice)}`}>{eur(l.benefice)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
              <td className="px-4 py-3">Total</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.siteVentes)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.siteProduits + total.siteEmballage + total.siteEnvoi)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.meta)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${couleur(total.gainSite)}`}>{eur(total.gainSite)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.tkVentes)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.tkProduits + total.tkEmballage + total.tkEnvoi)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.tkPub)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${couleur(total.gainTikTok)}`}>{eur(total.gainTikTok)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${couleur(total.benefice)}`}>{eur(total.benefice)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="mt-3 space-y-1 text-xs text-slate-400">
        <p>
          * TikTok n&apos;a pas encore réglé ces commandes : le versement est estimé d&apos;après les commandes réglées des 60 derniers
          jours. « Versé par TikTok » a déjà les commissions et les affiliés retirés. Dernière commande TikTok importée :{' '}
          {derniereCommandeTikTok ? new Date(derniereCommandeTikTok).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '—'}.
        </p>
        <p>
          Coûts HT utilisés : pin&apos;s {COUT.pin.toFixed(2)} €, paire de clogs {COUT.crocs} €, fourrure {COUT.fourrure} €, emballage{' '}
          {COUT.emballageParColis.toFixed(2)} € et envoi {COUT.envoiParColis.toFixed(2)} € par colis, paiement site{' '}
          {(COUT.paiementTaux * 100).toFixed(1)} % + {COUT.paiementFixe.toFixed(2)} € par commande. Les packs comptent le nombre de
          pin&apos;s écrit dans leur nom. Pub TikTok Ads (GMV Max compris) lue par l'API TikTok Ads une fois connectée ; Snap non comptée.
        </p>
      </div>
    </div>
  );
}

type LigneDetail = [string, (c: Chiffres) => number, ('info' | 'nombre')?];

function Detail({
  titre,
  periode,
  lignes,
  gain,
  jour,
  total,
  eur,
}: {
  titre: string;
  periode: string;
  lignes: LigneDetail[];
  gain: (c: Chiffres) => number;
  jour: Chiffres;
  total: Chiffres;
  eur: (n: number) => string;
}) {
  const montant = (n: number, genre?: 'info' | 'nombre') => {
    if (genre === 'nombre') return <span className="tabular-nums text-slate-400">{n.toLocaleString('fr-FR')}</span>;
    if (genre === 'info') return <span className="tabular-nums text-slate-500">{eur(n)}</span>;
    return <span className={`tabular-nums ${n < 0 ? 'text-red-600' : 'text-slate-800'}`}>{n < 0 ? `− ${eur(-n)}` : eur(n)}</span>;
  };
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-2 grid grid-cols-[1fr_auto_auto] gap-x-4 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <span>{titre}</span>
        <span className="w-20 text-right">Aujourd&apos;hui</span>
        <span className="w-20 text-right">{periode}</span>
      </div>
      {lignes.map(([libelle, f, genre]) => (
        <div key={libelle} className="grid grid-cols-[1fr_auto_auto] gap-x-4 py-0.5 text-sm">
          <span className={genre ? 'text-slate-400' : 'text-slate-600'}>{libelle}</span>
          <span className="w-20 text-right">{montant(f(jour), genre)}</span>
          <span className="w-20 text-right">{montant(f(total), genre)}</span>
        </div>
      ))}
      <div className="mt-2 grid grid-cols-[1fr_auto_auto] gap-x-4 border-t border-slate-200 pt-2 font-bold">
        <span className="text-slate-900">Gain net HT</span>
        <span className={`w-20 text-right tabular-nums ${gain(jour) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{eur(gain(jour))}</span>
        <span className={`w-20 text-right tabular-nums ${gain(total) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{eur(gain(total))}</span>
      </div>
    </div>
  );
}
