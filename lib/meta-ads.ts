/** Dépenses pub Meta (Facebook / Instagram) jour par jour — API Marketing, lecture seule
 * (2026-12-16). Utilisateur système « Hub Lecture Pubs » (accès « Afficher les performances » au
 * compte pub Pimp it), app « Hub Lecture Pubs ». Variables Railway : META_ADS_TOKEN (token de
 * l'utilisateur système, sans expiration) et META_AD_ACCOUNT_ID (numéro du compte pub, sans act_).
 * Les dates sont celles du fuseau du compte pub. */

const VERSION = 'v21.0';

export const metaAdsConfigure = () => !!process.env.META_ADS_TOKEN && !!process.env.META_AD_ACCOUNT_ID;

/** Dépense Meta par jour (clé « AAAA-MM-JJ ») entre deux dates incluses. */
export async function depensesMetaParJour(depuis: string, jusqua: string): Promise<Map<string, number>> {
  const token = process.env.META_ADS_TOKEN;
  const compte = (process.env.META_AD_ACCOUNT_ID ?? '').replace(/^act_/, '');
  if (!token || !compte) throw new Error('META_ADS_TOKEN / META_AD_ACCOUNT_ID manquants sur Railway.');

  const parJour = new Map<string, number>();
  const params = new URLSearchParams({
    level: 'account',
    time_increment: '1',
    fields: 'spend',
    time_range: JSON.stringify({ since: depuis, until: jusqua }),
    limit: '500',
    access_token: token,
  });
  let url: string | null = `https://graph.facebook.com/${VERSION}/act_${compte}/insights?${params}`;
  while (url) {
    const res: Response = await fetch(url, { cache: 'no-store' });
    const data = (await res.json().catch(() => null)) as
      | { data?: { date_start: string; spend: string }[]; paging?: { next?: string }; error?: { message: string } }
      | null;
    if (!res.ok || !data || data.error) throw new Error(`Meta ${res.status} : ${data?.error?.message ?? 'réponse illisible'}`);
    for (const l of data.data ?? []) parJour.set(l.date_start, (parJour.get(l.date_start) ?? 0) + (Number(l.spend) || 0));
    url = data.paging?.next ?? null;
  }
  return parJour;
}
