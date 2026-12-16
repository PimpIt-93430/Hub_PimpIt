import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** API TikTok Ads (Marketing API, « TikTok API for Business ») — lecture de la dépense pub jour par
 * jour, GMV Max compris (2026-12-16). App « Hub Lecture Pubs » sur business-api.tiktok.com.
 * Variables Railway : TIKTOK_ADS_APP_ID et TIKTOK_ADS_SECRET (page de l'app). Le jeton (sans
 * expiration) et les comptes pub autorisés sont dans tiktok_ads_connexion (migration 0158), obtenus
 * par /api/tiktok-ads/connecter → autorisation TikTok → /api/tiktok-ads/callback. */

const API = 'https://business-api.tiktok.com/open_api/v1.3';

export const tiktokAdsConfigure = () => !!process.env.TIKTOK_ADS_APP_ID && !!process.env.TIKTOK_ADS_SECRET;

export function urlAutorisationTikTokAds(redirectUri: string, state: string) {
  const p = new URLSearchParams({ app_id: process.env.TIKTOK_ADS_APP_ID ?? '', state, redirect_uri: redirectUri });
  return `https://business-api.tiktok.com/portal/auth?${p}`;
}

type Reponse<T> = { code: number; message: string; data?: T };

async function appel<T>(chemin: string, token: string, params: Record<string, unknown>): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) q.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  const res = await fetch(`${API}${chemin}?${q}`, { headers: { 'Access-Token': token }, cache: 'no-store' });
  const r = (await res.json().catch(() => null)) as Reponse<T> | null;
  if (!r || r.code !== 0) throw new Error(`TikTok Ads ${chemin} : ${r?.message ?? res.status}`);
  return r.data as T;
}

/** Échange le code d'autorisation contre le jeton et l'enregistre. */
export async function echangerCodeTikTokAds(authCode: string) {
  const res = await fetch(`${API}/oauth2/access_token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: process.env.TIKTOK_ADS_APP_ID, secret: process.env.TIKTOK_ADS_SECRET, auth_code: authCode }),
  });
  const r = (await res.json().catch(() => null)) as Reponse<{ access_token: string; advertiser_ids?: string[]; scope?: unknown }> | null;
  if (!r || r.code !== 0 || !r.data?.access_token) throw new Error(`TikTok Ads : ${r?.message ?? res.status}`);
  const supabase = await creerClientSupabaseServeur();
  const { error } = await supabase.from('tiktok_ads_connexion').upsert({
    id: true,
    access_token: r.data.access_token,
    advertiser_ids: r.data.advertiser_ids ?? [],
    scope: r.data.scope ?? null,
    mis_a_jour_le: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  return (r.data.advertiser_ids ?? []).length;
}

export async function tiktokAdsConnecte() {
  const supabase = await creerClientSupabaseServeur();
  const { data } = await supabase.from('tiktok_ads_connexion').select('access_token, advertiser_ids').eq('id', true).maybeSingle();
  return data as { access_token: string; advertiser_ids: string[] } | null;
}

/** Dépense pub TikTok par jour (clé « AAAA-MM-JJ », fuseau du compte pub), tous comptes autorisés.
 * Rapport « integrated » au niveau compte (toutes campagnes), puis rapport GMV Max (ses campagnes ne
 * sont pas toujours dans le rapport integrated) — on garde, jour par jour, le plus grand des deux pour
 * ne pas compter deux fois la même dépense. Par tranches de 30 jours (limite TikTok). */
export async function depensesTikTokAdsParJour(depuis: string, jusqua: string): Promise<Map<string, number>> {
  const cx = await tiktokAdsConnecte();
  if (!cx) throw new Error('TikTok Ads pas connecté (bouton « Connecter TikTok Ads »).');
  const total = new Map<string, number>();
  const tranches: [string, string][] = [];
  for (let d = new Date(`${depuis}T12:00:00Z`); d.toISOString().slice(0, 10) <= jusqua; d = new Date(d.getTime() + 30 * 86_400_000)) {
    const fin = new Date(Math.min(d.getTime() + 29 * 86_400_000, new Date(`${jusqua}T12:00:00Z`).getTime()));
    tranches.push([d.toISOString().slice(0, 10), fin.toISOString().slice(0, 10)]);
  }
  for (const advertiserId of cx.advertiser_ids) {
    const integre = new Map<string, number>();
    const gmvMax = new Map<string, number>();
    for (const [debut, fin] of tranches) {
      const r = await appel<{ list?: { dimensions: { stat_time_day: string }; metrics: { spend: string } }[] }>('/report/integrated/get/', cx.access_token, {
        advertiser_id: advertiserId,
        report_type: 'BASIC',
        data_level: 'AUCTION_ADVERTISER',
        dimensions: ['stat_time_day'],
        metrics: ['spend'],
        start_date: debut,
        end_date: fin,
        page_size: 1000,
      });
      for (const l of r.list ?? []) integre.set(l.dimensions.stat_time_day.slice(0, 10), Number(l.metrics.spend) || 0);
      try {
        const g = await appel<{ list?: { dimensions: { stat_time_day: string }; metrics: { cost: string } }[] }>('/gmv_max/report/get/', cx.access_token, {
          advertiser_id: advertiserId,
          dimensions: ['advertiser_id', 'stat_time_day'],
          metrics: ['cost'],
          start_date: debut,
          end_date: fin,
          page_size: 1000,
        });
        for (const l of g.list ?? []) {
          const j = l.dimensions.stat_time_day.slice(0, 10);
          gmvMax.set(j, (gmvMax.get(j) ?? 0) + (Number(l.metrics.cost) || 0));
        }
      } catch {
        // Pas de GMV Max sur ce compte, ou paramètres refusés : le rapport integrated suffit.
      }
    }
    for (const j of new Set([...integre.keys(), ...gmvMax.keys()])) {
      total.set(j, (total.get(j) ?? 0) + Math.max(integre.get(j) ?? 0, gmvMax.get(j) ?? 0));
    }
  }
  return total;
}
