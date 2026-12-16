import { createHmac } from 'node:crypto';

import { depensesPubParMoisQonto } from '@/lib/qonto';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/**
 * Client API TikTok Shop (Partner API, versions 202309+) — LECTURE SEULE (travail du 2026-12-11).
 *
 * Clés : TIKTOK_APP_KEY / TIKTOK_APP_SECRET (.env.local + Vercel). Jetons OAuth de la boutique
 * dans la table tiktok_connexion (migration 0145), obtenus via /api/tiktok/callback quand un admin
 * clique « Autoriser » sur /tiktok-shop/analyse.
 *
 * Signature (doc officielle « Sign your API request ») :
 *   1. paramètres de requête sauf `sign` et `access_token`, triés par nom ;
 *   2. concaténés en `{clé}{valeur}` ;
 *   3. préfixés par le chemin de l'API ;
 *   4. suivis du corps JSON brut (sauf multipart) ;
 *   5. entourés du secret : secret + chaîne + secret ;
 *   6. HMAC-SHA256 avec le secret, en hexadécimal.
 * Le jeton part dans l'en-tête `x-tts-access-token`.
 */

export const TIKTOK_API = 'https://open-api.tiktokglobalshop.com';
const TIKTOK_AUTH = 'https://auth.tiktok-shops.com';

function cles() {
  const appKey = process.env.TIKTOK_APP_KEY;
  const appSecret = process.env.TIKTOK_APP_SECRET;
  if (!appKey || !appSecret) throw new Error('TIKTOK_APP_KEY / TIKTOK_APP_SECRET manquants (.env.local ou Vercel).');
  return { appKey, appSecret };
}

export function signer(chemin: string, params: Record<string, string>, corps: string, secret: string): string {
  const base =
    chemin +
    Object.keys(params)
      .filter((k) => k !== 'sign' && k !== 'access_token')
      .sort()
      .map((k) => `${k}${params[k]}`)
      .join('') +
    corps;
  return createHmac('sha256', secret).update(secret + base + secret).digest('hex');
}

// ---------- OAuth ----------

type ReponseJeton = {
  access_token: string;
  access_token_expire_in: number; // horodatage Unix (s) d'expiration
  refresh_token: string;
  refresh_token_expire_in: number;
  open_id?: string;
  seller_name?: string;
  seller_base_region?: string;
};

async function appelJeton(chemin: string, params: Record<string, string>): Promise<ReponseJeton> {
  const url = `${TIKTOK_AUTH}${chemin}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { cache: 'no-store' });
  const json = await res.json();
  if (!res.ok || json.code !== 0) throw new Error(`TikTok auth ${json.code ?? res.status} : ${json.message ?? 'erreur'}`);
  return json.data as ReponseJeton;
}

async function enregistrerJeton(d: ReponseJeton) {
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase.from('tiktok_connexion').upsert({
    id: true,
    access_token: d.access_token,
    access_token_expire_le: new Date(d.access_token_expire_in * 1000).toISOString(),
    refresh_token: d.refresh_token,
    refresh_token_expire_le: new Date(d.refresh_token_expire_in * 1000).toISOString(),
    open_id: d.open_id ?? null,
    seller_name: d.seller_name ?? null,
    seller_base_region: d.seller_base_region ?? null,
    mis_a_jour_le: new Date().toISOString(),
  });
  if (error) throw new Error(`Enregistrement du jeton TikTok : ${error.message}`);
}

/** Échange le code reçu sur la Redirect URL contre les jetons, puis récupère les boutiques. */
export async function echangerCodeAutorisation(authCode: string) {
  const { appKey, appSecret } = cles();
  const d = await appelJeton('/api/v2/token/get', {
    app_key: appKey,
    app_secret: appSecret,
    auth_code: authCode,
    grant_type: 'authorized_code',
  });
  await enregistrerJeton(d);
  await synchroniserBoutiques();
  return d.seller_name ?? null;
}

/** Jeton valide (rafraîchi automatiquement s'il expire dans moins d'une heure). */
export async function jetonValide(): Promise<string> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase.from('tiktok_connexion').select('*').eq('id', true).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('TikTok Shop pas encore autorisé : clique « Autoriser » sur la page TikTok — Analyse.');
  if (new Date(data.access_token_expire_le).getTime() - Date.now() > 3600_000) return data.access_token;
  if (new Date(data.refresh_token_expire_le).getTime() < Date.now()) {
    throw new Error('Autorisation TikTok expirée : clique à nouveau « Autoriser ».');
  }
  const { appKey, appSecret } = cles();
  const d = await appelJeton('/api/v2/token/refresh', {
    app_key: appKey,
    app_secret: appSecret,
    refresh_token: data.refresh_token,
    grant_type: 'refresh_token',
  });
  await enregistrerJeton(d);
  return d.access_token;
}

export async function etatConnexion() {
  const supabase = await creerClientSupabaseServeur();
  const [{ data: c }, { data: boutiques }] = await Promise.all([
    supabase
      .from('tiktok_connexion')
      .select('seller_name, seller_base_region, access_token_expire_le, refresh_token_expire_le, mis_a_jour_le')
      .eq('id', true)
      .maybeSingle(),
    supabase.from('tiktok_boutiques').select('shop_id, nom, region, code'),
  ]);
  return {
    clesPresentes: Boolean(process.env.TIKTOK_APP_KEY && process.env.TIKTOK_APP_SECRET),
    connecte: Boolean(c),
    vendeur: c?.seller_name ?? null,
    region: c?.seller_base_region ?? null,
    expireLe: c?.refresh_token_expire_le ?? null,
    boutiques: boutiques ?? [],
  };
}

// ---------- Appels API signés ----------

type Methode = 'GET' | 'POST';

export async function appelTikTok<T = any>(
  methode: Methode,
  chemin: string,
  options: { query?: Record<string, string | number | undefined>; corps?: unknown; shopCipher?: string | null } = {},
): Promise<T> {
  const { appKey, appSecret } = cles();
  const jeton = await jetonValide();
  const params: Record<string, string> = { app_key: appKey, timestamp: String(Math.floor(Date.now() / 1000)) };
  if (options.shopCipher) params.shop_cipher = options.shopCipher;
  for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined && v !== '') params[k] = String(v);
  const corps = options.corps === undefined ? '' : JSON.stringify(options.corps);
  params.sign = signer(chemin, params, corps, appSecret);

  // Petite relance sur limite de débit (429 / code 36009004) : l'import historique enchaîne les pages.
  for (let essai = 0; essai < 4; essai++) {
    const res = await fetch(`${TIKTOK_API}${chemin}?${new URLSearchParams(params)}`, {
      method: methode,
      headers: { 'content-type': 'application/json', 'x-tts-access-token': jeton },
      body: methode === 'POST' ? corps || '{}' : undefined,
      cache: 'no-store',
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 429 || json.code === 36009004) {
      await new Promise((r) => setTimeout(r, 1500 * (essai + 1)));
      continue;
    }
    if (!res.ok || json.code !== 0) {
      throw new Error(`TikTok ${chemin} → ${json.code ?? res.status} : ${json.message ?? res.statusText}`);
    }
    return json.data as T;
  }
  throw new Error(`TikTok ${chemin} : limite de débit dépassée, réessaie dans une minute.`);
}

export async function synchroniserBoutiques() {
  const data = await appelTikTok<{ shops: Array<Record<string, string>> }>('GET', '/authorization/202309/shops');
  const supabase = await creerClientSupabaseServeur();
  const lignes = (data.shops ?? []).map((s) => ({
    shop_id: s.id,
    shop_cipher: s.cipher,
    nom: s.name ?? null,
    region: s.region ?? null,
    seller_type: s.seller_type ?? null,
    code: s.code ?? null,
    mis_a_jour_le: new Date().toISOString(),
  }));
  if (lignes.length) {
    const { error } = await supabase.from('tiktok_boutiques').upsert(lignes);
    if (error) throw new Error(error.message);
  }
  return lignes;
}

async function boutiques() {
  const supabase = await creerClientSupabaseServeur();
  const { data } = await supabase.from('tiktok_boutiques').select('shop_id, shop_cipher, region');
  return data ?? [];
}

// ---------- Import de l'historique (lecture seule côté TikTok) ----------

const num = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(v));
const date = (s: unknown) => (s ? new Date(Number(s) * 1000).toISOString() : null);

/** Détail d'un paiement TikTok (colonnes de la migration 0148), même calcul que son remplissage SQL. */
function detailPaiement(x: any) {
  const n = (v: unknown) => Number(v || 0) || 0;
  const r = x.revenue_breakdown ?? {};
  const s = x.shipping_cost_breakdown ?? {};
  const f = x.fee_tax_breakdown?.fee ?? {};
  return {
    ventes_brutes: n(r.subtotal_before_discount_amount),
    remboursements: n(r.refund_subtotal_before_discount_amount),
    reductions_vendeur: n(r.seller_discount_amount) + n(r.seller_discount_refund_amount),
    port_client: n(s.customer_paid_shipping_fee_amount),
    port_tiktok: n(s.shipping_fee_discount_amount) + n(s.tiktok_shop_shipping_incentive_amount),
    commission: n(f.platform_commission_amount),
    promo_smart: n(f.smart_promotion_fee_amount),
    affilies:
      n(f.affiliate_commission_amount) +
      n(f.affiliate_ads_commission_amount) +
      n(f.affiliate_partner_commission_amount) +
      n(f.external_affiliate_marketing_fee_amount),
    pub_gmv_max: n(f.gmv_max_ad_fee_amount) + n(f.tap_shop_ads_commission) + n(f.gmv_max_coupon_fee),
  };
}

/** Importe une page de commandes (≤ 100) d'une boutique et renvoie le jeton de page suivante. */
export async function importerPageCommandes(
  shopId: string,
  shopCipher: string,
  pageToken?: string,
  depuisUnix?: number,
  filtre: 'creation' | 'maj' = 'creation',
) {
  const data = await appelTikTok<{ orders?: any[]; next_page_token?: string; total_count?: number }>(
    'POST',
    '/order/202309/orders/search',
    {
      shopCipher,
      query: { page_size: 100, page_token: pageToken, sort_field: filtre === 'maj' ? 'update_time' : 'create_time', sort_order: 'ASC' },
      corps: depuisUnix ? (filtre === 'maj' ? { update_time_ge: depuisUnix } : { create_time_ge: depuisUnix }) : {},
    },
  );
  const lignes = (data.orders ?? []).map((o) => ({
    order_id: o.id,
    shop_id: shopId,
    statut: o.status ?? null,
    cree_le: date(o.create_time),
    paye_le: date(o.paid_time),
    devise: o.payment?.currency ?? null,
    total: num(o.payment?.total_amount),
    sous_total_produits: num(o.payment?.sub_total),
    frais_livraison_client: num(o.payment?.shipping_fee),
    remises_vendeur: num(o.payment?.seller_discount),
    remises_plateforme: num(o.payment?.platform_discount),
    pays: o.recipient_address?.region_code ?? null,
    nb_articles: Array.isArray(o.line_items) ? o.line_items.length : null,
    type_livraison: o.delivery_type ?? o.shipping_type ?? null,
    brut: o,
    importe_le: new Date().toISOString(),
  }));
  if (lignes.length) {
    const supabase = await creerClientSupabaseServeur();
    const { error } = await supabase.from('tiktok_commandes').upsert(lignes);
    if (error) throw new Error(error.message);
    // Articles à plat (migration 0147) : la page Analyse les additionne dans la base au lieu de
    // relire le JSON complet de chaque commande (trop lent, > 8 s).
    const articles = (data.orders ?? []).flatMap((o) =>
      ((o.line_items ?? []) as any[]).map((li, i) => ({
        order_id: o.id,
        rang: i + 1,
        sku_id: li.sku_id ?? null,
        produit: li.product_name ?? null,
        variante: li.sku_name || null,
        seller_sku: li.seller_sku || null,
        prix: num(li.sale_price),
        quantite: num(li.quantity) ?? 1,
      })),
    );
    if (articles.length) {
      const { error: e2 } = await supabase.from('tiktok_commande_articles').upsert(articles, { onConflict: 'order_id,rang' });
      if (e2) throw new Error(e2.message);
    }
  }
  return { importees: lignes.length, suivant: data.next_page_token || null, total: data.total_count ?? null };
}

/** Une page de relevés financiers (paiements versés par TikTok, RELEVES_PAR_ETAPE par appel) puis
 * leurs transactions par commande : revenus, commissions, frais d'expédition facturés par TikTok,
 * remboursements. Découpé en petites étapes : d'un seul bloc, les ~500 relevés de la France
 * dépassaient le temps de réponse du serveur (« unexpected response », 2026-12-11). */
const RELEVES_PAR_ETAPE = 10;
export async function importerPageReleves(shopCipher: string, depuisUnix: number, pageToken?: string) {
  let nbReleves = 0;
  let nbTransactions = 0;
  const supabase = await creerClientSupabaseServeur();
  {
    const page = await appelTikTok<{ statements?: any[]; next_page_token?: string }>('GET', '/finance/202309/statements', {
      shopCipher,
      query: {
        statement_time_ge: depuisUnix,
        page_size: RELEVES_PAR_ETAPE,
        sort_field: 'statement_time',
        sort_order: 'ASC',
        page_token: pageToken,
      },
    });
    for (const releve of page.statements ?? []) {
      nbReleves++;
      let tPage: string | undefined;
      do {
        const t = await appelTikTok<{ statement_transactions?: any[]; transactions?: any[]; next_page_token?: string }>(
          'GET',
          `/finance/202501/statements/${releve.id}/statement_transactions`,
          { shopCipher, query: { page_size: 100, page_token: tPage, sort_field: 'order_create_time' } },
        );
        const liste = t.statement_transactions ?? t.transactions ?? [];
        const lignes = liste.map((x: any) => ({
          id: String(x.id ?? `${releve.id}-${x.order_id}-${x.type}`),
          statement_id: String(releve.id),
          order_id: x.order_id ?? null,
          type: x.type ?? null,
          date: date(x.order_create_time ?? releve.statement_time),
          devise: x.currency ?? releve.currency ?? null,
          montant_regle: num(x.settlement_amount),
          revenu: num(x.revenue_amount),
          frais: num(x.fee_tax_amount ?? x.fee_amount),
          frais_expedition: num(x.shipping_cost_amount),
          ...detailPaiement(x),
          brut: x,
          importe_le: new Date().toISOString(),
        }));
        if (lignes.length) {
          const { error } = await supabase.from('tiktok_transactions').upsert(lignes);
          if (error) throw new Error(error.message);
        }
        nbTransactions += lignes.length;
        tPage = t.next_page_token || undefined;
      } while (tPage);
    }
    return { nbReleves, nbTransactions, suivant: page.next_page_token || null };
  }
}

export type EtatImportTikTok = {
  shopIndex: number;
  phase: 'commandes' | 'finances' | 'pub';
  pageToken: string | null;
  depuis: number | null; // unix, fixé au début de chaque boutique
};

const JOUR = 86400;

/** Point de départ d'une boutique : 2 ans au premier import ; ensuite seulement depuis la dernière
 * commande déjà importée moins 30 jours (pour rafraîchir les statuts : livrée, annulée,
 * remboursée…). Une mise à jour ne relit donc que quelques pages au lieu de tout l'historique. */
async function departBoutique(shopId: string) {
  const supabase = await creerClientSupabaseServeur();
  const { data } = await supabase
    .from('tiktok_commandes')
    .select('cree_le')
    .eq('shop_id', shopId)
    .order('cree_le', { ascending: false })
    .limit(1)
    .maybeSingle();
  const maintenant = Math.floor(Date.now() / 1000);
  if (!data?.cree_le) return maintenant - 2 * 365 * JOUR;
  return Math.floor(new Date(data.cree_le).getTime() / 1000) - 30 * JOUR;
}

/** Import (toutes les boutiques autorisées), une petite étape par appel : une page de 100
 * commandes, ou 10 relevés financiers. L'appelant relance tant que `termine` est faux. Reprendre
 * après une erreur ne refait que la fin (cf. departBoutique). */
export async function importerHistorique(etat?: EtatImportTikTok) {
  const liste = await boutiques();
  const e: EtatImportTikTok = etat ?? { shopIndex: 0, phase: 'commandes', pageToken: null, depuis: null };
  const b = liste[e.shopIndex];
  if (!b) {
    if (e.phase === 'pub') return { termine: true, etat: e, message: 'Import terminé.' };
    // Dernière étape : la pub payée par carte, relevée sur Qonto en une seule lecture — TikTok
    // (tiktok_pub_mensuelle, migration 0148) et tous les canaux (pub_mensuelle, migration 0154).
    const depenses = await depensesPubParMoisQonto();
    const supabase = await creerClientSupabaseServeur();
    const maintenant = new Date().toISOString();
    const lignes = depenses
      .filter((d) => d.canal === 'tiktok')
      .map((d) => ({ mois: d.mois, montant: d.montant, nb_paiements: d.nb, mis_a_jour_le: maintenant }));
    if (lignes.length) {
      const { error } = await supabase.from('tiktok_pub_mensuelle').upsert(lignes);
      if (error) throw new Error(error.message);
    }
    if (depenses.length) {
      const { error } = await supabase
        .from('pub_mensuelle')
        .upsert(depenses.map((d) => ({ canal: d.canal, mois: d.mois, montant: d.montant, nb_paiements: d.nb, mis_a_jour_le: maintenant })));
      if (error) throw new Error(error.message);
    }
    const total = lignes.reduce((s, l) => s + l.montant, 0);
    return {
      termine: false,
      etat: { ...e, phase: 'pub' as const },
      message: `Pub TikTok (Qonto) : ${Math.round(total).toLocaleString('fr-FR')} € sur ${lignes.length} mois.`,
    };
  }
  const depuis = e.depuis ?? (await departBoutique(b.shop_id));
  const pays = b.region ?? b.shop_id;

  if (e.phase === 'commandes') {
    const r = await importerPageCommandes(b.shop_id, b.shop_cipher, e.pageToken ?? undefined, depuis);
    if (r.suivant) {
      return { termine: false, etat: { ...e, depuis, pageToken: r.suivant }, message: `${pays} : ${r.importees} commandes importées…` };
    }
    return {
      termine: false,
      etat: { ...e, depuis, phase: 'finances' as const, pageToken: null },
      message: `${pays} : commandes à jour, paiements…`,
    };
  }

  // Les relevés arrivent quelques jours après la commande : 15 jours de marge en plus.
  const f = await importerPageReleves(b.shop_cipher, depuis - 15 * JOUR, e.pageToken ?? undefined);
  if (f.suivant) {
    return {
      termine: false,
      etat: { ...e, depuis, pageToken: f.suivant },
      message: `${pays} : ${f.nbReleves} relevés, ${f.nbTransactions} lignes de paiement…`,
    };
  }
  return {
    termine: false,
    etat: { shopIndex: e.shopIndex + 1, phase: 'commandes' as const, pageToken: null, depuis: null },
    message: `${pays} : terminé.`,
  };
}

// ---------- Mise à jour rapide (page Bénéfice par jour, 2026-12-16) ----------

export type EtatMajRapide = { shopIndex: number; phase: 'commandes' | 'finances'; pageToken: string | null; depuis: number | null };

/** Boutiques, France en premier (presque toutes les ventes). */
async function boutiquesFranceDabord() {
  return (await boutiques()).sort((a, b) => (a.region === 'FR' ? -1 : b.region === 'FR' ? 1 : 0));
}

/** Ne relit que les commandes modifiées (nouvelles, payées, annulées, expédiées…) depuis le dernier
 * passage sur chaque boutique, au lieu de 30 jours de commandes. Rien si le dernier passage date de
 * moins de 3 minutes. Les relevés de paiement (France) ne sont relus qu'une fois toutes les 12 h, et
 * la pub Qonto reste sur TikTok — Analyse. Une page par appel, comme importerHistorique. */
export async function majRapideTikTok(etat?: EtatMajRapide): Promise<{ termine: boolean; etat: EtatMajRapide; nouvelles: number }> {
  const supabase = await creerClientSupabaseServeur();
  const liste = await boutiquesFranceDabord();
  const e: EtatMajRapide = etat ?? { shopIndex: 0, phase: 'commandes', pageToken: null, depuis: null };
  const maintenant = Math.floor(Date.now() / 1000);

  if (!etat) {
    const { data } = await supabase.from('tiktok_commandes').select('importe_le').order('importe_le', { ascending: false }).limit(1).maybeSingle();
    if (data?.importe_le && maintenant - new Date(data.importe_le).getTime() / 1000 < 180) return { termine: true, etat: e, nouvelles: 0 };
  }

  const b = liste[e.shopIndex];
  if (!b) return { termine: true, etat: e, nouvelles: 0 };

  if (e.phase === 'commandes') {
    let depuis = e.depuis;
    if (depuis === null) {
      const { data } = await supabase
        .from('tiktok_commandes')
        .select('importe_le')
        .eq('shop_id', b.shop_id)
        .order('importe_le', { ascending: false })
        .limit(1)
        .maybeSingle();
      // 1 h de marge ; boutique jamais importée : 30 jours.
      depuis = data?.importe_le ? Math.floor(new Date(data.importe_le).getTime() / 1000) - 3600 : maintenant - 30 * JOUR;
    }
    const r = await importerPageCommandes(b.shop_id, b.shop_cipher, e.pageToken ?? undefined, depuis, 'maj');
    if (r.suivant) return { termine: false, etat: { ...e, depuis, pageToken: r.suivant }, nouvelles: r.importees };
    // Relevés : seulement pour la France, et au plus une fois toutes les 12 h.
    if (b.region === 'FR') {
      const { data } = await supabase.from('tiktok_transactions').select('importe_le').order('importe_le', { ascending: false }).limit(1).maybeSingle();
      if (!data?.importe_le || maintenant - new Date(data.importe_le).getTime() / 1000 > 12 * 3600) {
        return { termine: false, etat: { ...e, phase: 'finances', pageToken: null, depuis: maintenant - 20 * JOUR }, nouvelles: r.importees };
      }
    }
    return { termine: false, etat: { shopIndex: e.shopIndex + 1, phase: 'commandes', pageToken: null, depuis: null }, nouvelles: r.importees };
  }

  const f = await importerPageReleves(b.shop_cipher, e.depuis ?? maintenant - 20 * JOUR, e.pageToken ?? undefined);
  if (f.suivant) return { termine: false, etat: { ...e, pageToken: f.suivant }, nouvelles: 0 };
  return { termine: false, etat: { shopIndex: e.shopIndex + 1, phase: 'commandes', pageToken: null, depuis: null }, nouvelles: 0 };
}
