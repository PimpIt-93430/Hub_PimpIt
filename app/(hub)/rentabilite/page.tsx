import Link from 'next/link';

import { dateDuJourFrance, debutJourFrance } from '@/lib/dateFrance';
import { depensesMetaParJour, metaAdsConfigure } from '@/lib/meta-ads';
import { exigerAdmin } from '@/lib/roles';
import { ventesSiteParJour, type JourSite } from '@/lib/shopify';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import ActualiserTikTok from './ActualiserTikTok';

/** Bénéfice par jour — site et TikTok Shop (2026-12-16, « je veux savoir aujourd'hui j'ai gagné X »).
 * Pas les pop-ups ni les charges fixes (demande utilisateur). Tout en HT : la TVA des ventes est à
 * reverser, celle des achats se récupère.
 * - Site : ventes HT − frais de paiement − produits − envoi − pub Meta (API, au jour près).
 * - TikTok : ce que TikTok verse (relevé réel, sinon estimé) − TVA des ventes − produits − envoi.
 * - Pub payée par carte (TikTok Ads, Snap) : connue au mois sur Qonto, répartie sur les jours. */

const PERIODES = [7, 30, 90];

// Mêmes coûts HT que TikTok — Analyse (HYPOTHESES_DEFAUT).
const COUT = {
  pin: 0.15,
  crocs: 20,
  fourrure: 2,
  emballageParColis: 0.13 + 0.1 + 0.05, // enveloppe + lettre + pochon
  envoiParColis: 1.8,
  paiementTaux: 0.015, // frais de paiement du site (Shopify Payments / PayPal), estimés
  paiementFixe: 0.25,
};
const TVA = 0.2;

type Articles = { commandes: number; pins: number; pinsPacks: number; crocs: number; fourrures: number };
const coutProduits = (a: Articles) =>
  (a.pins + a.pinsPacks) * COUT.pin + a.crocs * COUT.crocs + a.fourrures * COUT.fourrure + a.commandes * COUT.emballageParColis;

type LigneTikTok = {
  jour: string;
  commandes: number;
  ventes: number;
  base_tva: number;
  encaisse: number;
  encaisse_estime: number;
  pins: number;
  pins_packs: number;
  crocs: number;
  fourrures: number;
};

const VIDE_SITE: JourSite = { ventes: 0, commandes: 0, pins: 0, pinsPacks: 0, crocs: 0, fourrures: 0 };

export default async function RentabilitePage({ searchParams }: { searchParams: Promise<{ jours?: string }> }) {
  await exigerAdmin();
  const { jours: joursParam } = await searchParams;
  const nbJours = PERIODES.includes(Number(joursParam)) ? Number(joursParam) : 7;

  // Jours à Paris, du plus récent au plus ancien.
  const maintenant = new Date();
  const jours: string[] = [];
  for (let i = 0; i < nbJours; i++) jours.push(dateDuJourFrance(new Date(maintenant.getTime() - i * 86_400_000)));
  const aujourdhui = jours[0];
  const premierJour = jours[jours.length - 1];
  const depuis = debutJourFrance(new Date(`${premierJour}T12:00:00Z`)).toISOString();

  const supabase = await creerClientSupabaseServeur();
  const [tiktokRes, pubRes, derniereRes, site, meta] = await Promise.all([
    supabase.rpc('rentabilite_tiktok_jours', { p_depuis: premierJour }),
    supabase.from('pub_mensuelle').select('canal, mois, montant').in('canal', ['tiktok', 'snap']).gte('mois', premierJour.slice(0, 7)),
    supabase.from('tiktok_commandes').select('cree_le').order('cree_le', { ascending: false }).limit(1).maybeSingle(),
    ventesSiteParJour(depuis).catch((e: Error) => e),
    metaAdsConfigure()
      ? depensesMetaParJour(premierJour, aujourdhui).catch((e: Error) => e)
      : Promise.resolve(new Error('accès Meta pas branché (META_ADS_TOKEN / META_AD_ACCOUNT_ID sur Railway).')),
  ]);
  const tiktokErreur = tiktokRes.error;
  const pubMois = pubRes.data ?? [];
  const derniereCommande = derniereRes.data?.cree_le as string | undefined;

  const tiktok = new Map<string, LigneTikTok>(
    ((tiktokRes.data ?? []) as Record<string, unknown>[]).map((l) => {
      const n = (k: string) => Number(l[k]) || 0;
      const ligne: LigneTikTok = {
        jour: String(l.jour),
        commandes: n('commandes'),
        ventes: n('ventes'),
        base_tva: n('base_tva'),
        encaisse: n('encaisse'),
        encaisse_estime: n('encaisse_estime'),
        pins: n('pins'),
        pins_packs: n('pins_packs'),
        crocs: n('crocs'),
        fourrures: n('fourrures'),
      };
      return [ligne.jour, ligne];
    }),
  );
  const ventesSite: Map<string, JourSite> = site instanceof Error ? new Map() : site;
  const pubMeta: Map<string, number> = meta instanceof Error ? new Map() : meta;

  // Pub payée par carte (TTC sur Qonto → HT) répartie sur les jours du mois : mois passés ÷ nombre de
  // jours du mois ; mois en cours ÷ jours écoulés (Qonto ne connaît que ce qui est déjà débité).
  const pubCarteParJour = (jour: string) => {
    const mois = jour.slice(0, 7);
    const ttc = pubMois.filter((l) => l.mois === mois).reduce((t, l) => t + Number(l.montant), 0);
    const [a, m] = mois.split('-').map(Number);
    const joursMois = mois === aujourdhui.slice(0, 7) ? Number(aujourdhui.slice(8, 10)) : new Date(Date.UTC(a, m, 0)).getUTCDate();
    return ttc / (1 + TVA) / joursMois;
  };

  const lignes = jours.map((jour) => {
    const s = ventesSite.get(jour) ?? VIDE_SITE;
    const t = tiktok.get(jour);
    const siteHT = s.ventes / (1 + TVA);
    const siteFraisPaiement = s.ventes * COUT.paiementTaux + s.commandes * COUT.paiementFixe;
    const siteProduits = coutProduits(s);
    const siteEnvoi = s.commandes * COUT.envoiParColis;
    const pubMetaJour = pubMeta.get(jour) ?? 0;
    const gainSite = siteHT - siteFraisPaiement - siteProduits - siteEnvoi - pubMetaJour;

    const tkArticles = { commandes: t?.commandes ?? 0, pins: t?.pins ?? 0, pinsPacks: t?.pins_packs ?? 0, crocs: t?.crocs ?? 0, fourrures: t?.fourrures ?? 0 };
    const tkEncaisse = t?.encaisse ?? 0;
    const tkTva = ((t?.base_tva ?? 0) * TVA) / (1 + TVA);
    const tkProduits = coutProduits(tkArticles);
    const tkEnvoi = tkArticles.commandes * COUT.envoiParColis;
    const gainTikTok = tkEncaisse - tkTva - tkProduits - tkEnvoi;

    const pubCarte = pubCarteParJour(jour);
    return {
      jour,
      tkEstime: (t?.encaisse_estime ?? 0) > 0,
      chiffres: {
        siteVentes: s.ventes,
        siteHT,
        siteFraisPaiement,
        siteProduits,
        siteEnvoi,
        meta: pubMetaJour,
        gainSite,
        tkVentes: t?.ventes ?? 0,
        tkEncaisse,
        tkTva,
        tkProduits,
        tkEnvoi,
        gainTikTok,
        pubCarte,
        benefice: gainSite + gainTikTok - pubCarte,
      },
    };
  });
  type Chiffres = (typeof lignes)[number]['chiffres'];
  const total = Object.fromEntries(
    (Object.keys(lignes[0].chiffres) as (keyof Chiffres)[]).map((k) => [k, lignes.reduce((t, l) => t + l.chiffres[k], 0)]),
  ) as Chiffres;
  const jourJ = lignes[0].chiffres;

  const eur = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const nomJour = (j: string) =>
    new Date(`${j}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const couleur = (n: number) => (n >= 0 ? 'text-emerald-700' : 'text-red-700');

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Bénéfice par jour</h1>
          <p className="text-sm text-slate-400">
            Site + TikTok Shop, après produits, envois, frais et pubs — sans pop-ups ni charges fixes. Montants HT.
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

      {(meta instanceof Error || site instanceof Error || tiktokErreur) && (
        <div className="mb-4 space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {meta instanceof Error && <p>Pub Meta : {meta.message}</p>}
          {site instanceof Error && <p>Ventes du site : {site.message}</p>}
          {tiktokErreur && <p>TikTok : {tiktokErreur.message}</p>}
        </div>
      )}

      <section className="mb-6 grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl bg-slate-900 p-6 text-white">
          <p className="text-sm text-slate-300">Aujourd&apos;hui, tu as gagné</p>
          <p className={`mt-1 text-4xl font-bold tabular-nums ${jourJ.benefice >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {eur(jourJ.benefice)}
          </p>
          <p className="mt-2 text-sm text-slate-300">
            pour {eur(jourJ.siteVentes + jourJ.tkVentes)} de ventes TTC (site {eur(jourJ.siteVentes)} · TikTok {eur(jourJ.tkVentes)})
          </p>
          <p className="mt-1 text-xs text-slate-400">dont pub payée par carte ≈ − {eur(jourJ.pubCarte)}</p>
          <p className="mt-4 text-sm text-slate-300">
            Sur {nbJours} jours :{' '}
            <span className={`font-bold ${total.benefice >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{eur(total.benefice)}</span>
          </p>
        </div>
        <Detail
          titre="Site — aujourd'hui"
          gain={jourJ.gainSite}
          lignes={[
            ['Ventes HT', jourJ.siteHT],
            ['Frais de paiement (≈)', -jourJ.siteFraisPaiement],
            ['Produits et emballage', -jourJ.siteProduits],
            ['Envois', -jourJ.siteEnvoi],
            ['Pub Meta', -jourJ.meta],
          ]}
          eur={eur}
        />
        <Detail
          titre="TikTok Shop — aujourd'hui"
          gain={jourJ.gainTikTok}
          lignes={[
            [lignes[0].tkEstime ? 'Versé par TikTok (estimé)' : 'Versé par TikTok', jourJ.tkEncaisse],
            ['TVA à reverser', -jourJ.tkTva],
            ['Produits et emballage', -jourJ.tkProduits],
            ['Envois', -jourJ.tkEnvoi],
          ]}
          eur={eur}
        />
      </section>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">Jour</th>
              <th className="px-4 py-3 text-right">Ventes site</th>
              <th className="px-4 py-3 text-right">Pub Meta</th>
              <th className="px-4 py-3 text-right">Gain site</th>
              <th className="px-4 py-3 text-right">Ventes TikTok</th>
              <th className="px-4 py-3 text-right">Gain TikTok</th>
              <th className="px-4 py-3 text-right">Pub carte ≈</th>
              <th className="px-4 py-3 text-right">Bénéfice</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map(({ jour, tkEstime, chiffres: l }) => (
              <tr key={jour} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                <td className="px-4 py-2.5 font-medium capitalize text-slate-700">{nomJour(jour)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{eur(l.siteVentes)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">{l.meta ? `− ${eur(l.meta)}` : '—'}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${couleur(l.gainSite)}`}>{eur(l.gainSite)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{eur(l.tkVentes)}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${couleur(l.gainTikTok)}`}>
                  {eur(l.gainTikTok)}
                  {tkEstime && <span className="text-slate-300"> *</span>}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-red-600">− {eur(l.pubCarte)}</td>
                <td className={`px-4 py-2.5 text-right font-bold tabular-nums ${couleur(l.benefice)}`}>{eur(l.benefice)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
              <td className="px-4 py-3">Total</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.siteVentes)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.meta)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${couleur(total.gainSite)}`}>{eur(total.gainSite)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{eur(total.tkVentes)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${couleur(total.gainTikTok)}`}>{eur(total.gainTikTok)}</td>
              <td className="px-4 py-3 text-right tabular-nums text-red-600">− {eur(total.pubCarte)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${couleur(total.benefice)}`}>{eur(total.benefice)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="mt-3 space-y-1 text-xs text-slate-400">
        <p>
          * TikTok n&apos;a pas encore réglé ces commandes : le versement est estimé d&apos;après les commandes réglées des 60 derniers
          jours. Dernière commande TikTok importée :{' '}
          {derniereCommande ? new Date(derniereCommande).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '—'}.
        </p>
        <p>
          Coûts HT utilisés : pin&apos;s {COUT.pin.toFixed(2)} €, paire de clogs {COUT.crocs} €, fourrure {COUT.fourrure} €, emballage{' '}
          {COUT.emballageParColis.toFixed(2)} € et envoi {COUT.envoiParColis.toFixed(2)} € par colis, paiement site{' '}
          {(COUT.paiementTaux * 100).toFixed(1)} % + {COUT.paiementFixe.toFixed(2)} € par commande. Les packs comptent le nombre de
          pin&apos;s écrit dans leur nom. « Pub carte » = pub TikTok Ads + Snap du mois sur Qonto, répartie par jour.
        </p>
      </div>
    </div>
  );
}

function Detail({ titre, gain, lignes, eur }: { titre: string; gain: number; lignes: [string, number][]; eur: (n: number) => string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{titre}</p>
      {lignes.map(([libelle, montant]) => (
        <div key={libelle} className="flex justify-between py-0.5 text-sm">
          <span className="text-slate-600">{libelle}</span>
          <span className={`tabular-nums ${montant < 0 ? 'text-red-600' : 'text-slate-800'}`}>
            {montant < 0 ? `− ${eur(-montant)}` : eur(montant)}
          </span>
        </div>
      ))}
      <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-bold">
        <span className="text-slate-900">Gain</span>
        <span className={`tabular-nums ${gain >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{eur(gain)}</span>
      </div>
    </div>
  );
}
