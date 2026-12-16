import { debutJourFrance } from '@/lib/dateFrance';
import { depensesMetaParJour, metaAdsConfigure } from '@/lib/meta-ads';
import { ventesSiteParJour, type JourSite } from '@/lib/shopify';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { depensesTikTokAdsParJour, tiktokAdsConnecte } from '@/lib/tiktok-ads';

/** Gain net HT par jour, site et TikTok Shop (2026-12-16) — page Bénéfice par jour et accueil.
 * Pas les pop-ups ni les charges fixes, ni Snap. Pub TikTok Ads (GMV Max compris) au jour près par
 * l'API TikTok Ads une fois connectée (lib/tiktok-ads.ts), sinon non comptée.
 * - Site : ventes HT − frais de paiement − produits et emballage − envois − pub Meta (API).
 * - TikTok : versé par TikTok (relevé réel, sinon estimé ; commissions et affiliés déjà retirés)
 *   − TVA des ventes − produits et emballage − envois − pub TikTok Ads.
 * Réservé aux admins (fonction rentabilite_tiktok_jours, migration 0157). */

// Mêmes coûts HT que TikTok — Analyse (HYPOTHESES_DEFAUT).
export const COUT = {
  pin: 0.15,
  crocs: 20,
  fourrure: 2,
  emballageParColis: 0.13 + 0.1 + 0.05, // enveloppe + lettre + pochon
  envoiParColis: 1.8,
  paiementTaux: 0.015, // frais de paiement du site (Shopify Payments / PayPal), estimés
  paiementFixe: 0.25,
};
export const TVA = 0.2;

type Articles = { commandes: number; pins: number; pinsPacks: number; crocs: number; fourrures: number };
const coutProduits = (a: Articles) => (a.pins + a.pinsPacks) * COUT.pin + a.crocs * COUT.crocs + a.fourrures * COUT.fourrure;
const VIDE_SITE: JourSite = { ventes: 0, commandes: 0, pins: 0, pinsPacks: 0, crocs: 0, fourrures: 0 };

export type Chiffres = {
  siteVentes: number; // TTC
  siteCommandes: number;
  siteHT: number;
  siteFraisPaiement: number;
  siteProduits: number;
  siteEmballage: number;
  siteEnvoi: number;
  meta: number;
  gainSite: number;
  tkVentes: number; // GMV : payé par les clients, TTC
  tkCommandes: number;
  tkEncaisse: number;
  tkTva: number;
  tkProduits: number;
  tkEmballage: number;
  tkEnvoi: number;
  tkPub: number; // pub TikTok Ads (GMV Max compris), API TikTok Ads
  gainTikTok: number;
  benefice: number;
};

export type ResultatBenefice = {
  lignes: { jour: string; tkEstime: boolean; chiffres: Chiffres }[];
  total: Chiffres;
  erreurs: { meta?: string; site?: string; tiktok?: string; tiktokAds?: string };
  tiktokAdsBranche: boolean;
  derniereCommandeTikTok?: string;
};

/** `jours` : dates « AAAA-MM-JJ » à Paris, du plus récent au plus ancien. */
export async function calculerBenefices(jours: string[]): Promise<ResultatBenefice> {
  const aujourdhui = jours[0];
  const premierJour = jours[jours.length - 1];
  const depuis = debutJourFrance(new Date(`${premierJour}T12:00:00Z`)).toISOString();

  const supabase = await creerClientSupabaseServeur();
  const tiktokAdsBranche = !!(await tiktokAdsConnecte().catch(() => null));
  const [tiktokRes, derniereRes, site, meta, pubTikTok] = await Promise.all([
    supabase.rpc('rentabilite_tiktok_jours', { p_depuis: premierJour }),
    supabase.from('tiktok_commandes').select('cree_le').order('cree_le', { ascending: false }).limit(1).maybeSingle(),
    ventesSiteParJour(depuis).catch((e: Error) => e),
    metaAdsConfigure()
      ? depensesMetaParJour(premierJour, aujourdhui).catch((e: Error) => e)
      : Promise.resolve(new Error('accès Meta pas branché (META_ADS_TOKEN / META_AD_ACCOUNT_ID sur Railway).')),
    tiktokAdsBranche ? depensesTikTokAdsParJour(premierJour, aujourdhui).catch((e: Error) => e) : Promise.resolve(new Map<string, number>()),
  ]);

  const tiktok = new Map<string, Record<string, number>>();
  for (const l of (tiktokRes.data ?? []) as Record<string, unknown>[]) {
    const n: Record<string, number> = {};
    for (const k of Object.keys(l)) if (k !== 'jour') n[k] = Number(l[k]) || 0;
    tiktok.set(String(l.jour), n);
  }
  const ventesSite: Map<string, JourSite> = site instanceof Error ? new Map() : site;
  const pubMeta: Map<string, number> = meta instanceof Error ? new Map() : meta;
  const pubTikTokJour: Map<string, number> = pubTikTok instanceof Error ? new Map() : pubTikTok;

  const lignes = jours.map((jour) => {
    const s = ventesSite.get(jour) ?? VIDE_SITE;
    const t = tiktok.get(jour) ?? {};
    const v = (k: string) => t[k] ?? 0;

    const siteHT = s.ventes / (1 + TVA);
    const siteFraisPaiement = s.ventes * COUT.paiementTaux + s.commandes * COUT.paiementFixe;
    const siteProduits = coutProduits(s);
    const siteEmballage = s.commandes * COUT.emballageParColis;
    const siteEnvoi = s.commandes * COUT.envoiParColis;
    const metaJour = pubMeta.get(jour) ?? 0;
    const gainSite = siteHT - siteFraisPaiement - siteProduits - siteEmballage - siteEnvoi - metaJour;

    const tkCommandes = v('commandes');
    const tkEncaisse = v('encaisse');
    const tkTva = (v('base_tva') * TVA) / (1 + TVA);
    const tkProduits = coutProduits({ commandes: tkCommandes, pins: v('pins'), pinsPacks: v('pins_packs'), crocs: v('crocs'), fourrures: v('fourrures') });
    const tkEmballage = tkCommandes * COUT.emballageParColis;
    const tkEnvoi = tkCommandes * COUT.envoiParColis;
    const tkPub = pubTikTokJour.get(jour) ?? 0;
    const gainTikTok = tkEncaisse - tkTva - tkProduits - tkEmballage - tkEnvoi - tkPub;

    const chiffres: Chiffres = {
      siteVentes: s.ventes,
      siteCommandes: s.commandes,
      siteHT,
      siteFraisPaiement,
      siteProduits,
      siteEmballage,
      siteEnvoi,
      meta: metaJour,
      gainSite,
      tkVentes: v('ventes'),
      tkCommandes,
      tkEncaisse,
      tkTva,
      tkProduits,
      tkEmballage,
      tkEnvoi,
      tkPub,
      gainTikTok,
      benefice: gainSite + gainTikTok,
    };
    return { jour, tkEstime: v('encaisse_estime') > 0, chiffres };
  });

  const total = Object.fromEntries(
    (Object.keys(lignes[0].chiffres) as (keyof Chiffres)[]).map((k) => [k, lignes.reduce((t, l) => t + l.chiffres[k], 0)]),
  ) as Chiffres;

  return {
    lignes,
    total,
    erreurs: {
      meta: meta instanceof Error ? meta.message : undefined,
      site: site instanceof Error ? site.message : undefined,
      tiktok: tiktokRes.error?.message,
      tiktokAds: pubTikTok instanceof Error ? pubTikTok.message : undefined,
    },
    tiktokAdsBranche,
    derniereCommandeTikTok: (derniereRes.data?.cree_le as string | undefined) ?? undefined,
  };
}
