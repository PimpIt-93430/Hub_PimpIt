/** Pubs Meta dans le Hub (2026-12-18) : lecture des campagnes → ensembles → pubs avec leurs
 * chiffres, et modification des budgets / statuts. Utilisateur système « Hub Lecture Pubs », qui
 * a « Gérer les campagnes » sur le compte pub depuis le 2026-12-18. Mêmes variables Railway que
 * lib/meta-ads.ts (META_ADS_TOKEN, META_AD_ACCOUNT_ID).
 *
 * Meta limite vite le nombre de lectures (« User request limit reached ») : les lectures sont mises
 * en cache 5 minutes (étiquette TAG_META), vidé après chaque modification. Les montants Meta sont
 * en centimes ; ici tout est en euros sauf `budgetCentimes`. */

const VERSION = 'v21.0';
export const TAG_META = 'meta-pubs';

export type Stats = {
  depense: number;
  achats: number;
  ca: number;
  impressions: number;
  clics: number;
  ctr: number;
  cpm: number;
  frequence: number;
};

export const STATS_VIDES: Stats = { depense: 0, achats: 0, ca: 0, impressions: 0, clics: 0, ctr: 0, cpm: 0, frequence: 0 };

export const roas = (s: Stats) => (s.depense > 0 ? s.ca / s.depense : 0);
export const coutAchat = (s: Stats) => (s.achats > 0 ? s.depense / s.achats : null);

export type StatutMeta = 'ACTIVE' | 'PAUSED';

export type PubMeta = {
  id: string;
  nom: string;
  statut: string;
  effectif: string;
  miniature: string | null;
  stats: Stats;
};

export type EnsembleMeta = {
  id: string;
  nom: string;
  statut: string;
  effectif: string;
  /** Budget par jour en centimes, null si le budget est sur la campagne. */
  budgetCentimes: number | null;
  stats: Stats;
  pubs: PubMeta[];
};

export type CampagneMeta = {
  id: string;
  nom: string;
  statut: string;
  effectif: string;
  /** Budget par jour en centimes, null si le budget est sur chaque ensemble. */
  budgetCentimes: number | null;
  stats: Stats;
  ensembles: EnsembleMeta[];
};

export type JourMeta = { jour: string; depense: number; ca: number; achats: number };

function config() {
  const token = process.env.META_ADS_TOKEN;
  const compte = (process.env.META_AD_ACCOUNT_ID ?? '').replace(/^act_/, '');
  if (!token || !compte) throw new Error('META_ADS_TOKEN / META_AD_ACCOUNT_ID manquants sur Railway.');
  return { token, compte: `act_${compte}` };
}

type ReponseMeta<T> = { data?: T[]; paging?: { next?: string }; error?: { message: string; error_user_msg?: string } };

function messageErreur(e: { message: string; error_user_msg?: string } | undefined, status: number) {
  const m = e?.error_user_msg || e?.message || 'réponse illisible';
  if (/request limit/i.test(m)) return 'Meta limite le nombre de lectures pour le moment : réessaie dans quelques minutes.';
  return `Meta ${status} : ${m}`;
}

/** Lecture paginée d'une liste Meta, mise en cache 5 minutes. */
async function lireTout<T>(chemin: string, params: Record<string, string>): Promise<T[]> {
  const { token } = config();
  const q = new URLSearchParams({ ...params, limit: params.limit ?? '500', access_token: token });
  let url: string | null = `https://graph.facebook.com/${VERSION}/${chemin}?${q}`;
  const tout: T[] = [];
  for (let page = 0; url && page < 20; page++) {
    const res: Response = await fetch(url, { next: { revalidate: 300, tags: [TAG_META] } });
    const data = (await res.json().catch(() => null)) as ReponseMeta<T> | null;
    if (!res.ok || !data || data.error) throw new Error(messageErreur(data?.error, res.status));
    tout.push(...(data.data ?? []));
    url = data.paging?.next ?? null;
  }
  return tout;
}

type Action = { action_type: string; value: string };
type LigneInsight = {
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  date_start?: string;
  spend?: string;
  actions?: Action[];
  action_values?: Action[];
  impressions?: string;
  inline_link_clicks?: string;
  ctr?: string;
  cpm?: string;
  frequency?: string;
};

/** Achats et CA : « omni_purchase » (site + appli), sinon « purchase ». */
function valeurAchat(liste: Action[] | undefined): number {
  const v = (t: string) => Number(liste?.find((a) => a.action_type === t)?.value ?? NaN);
  const omni = v('omni_purchase');
  if (!Number.isNaN(omni)) return omni;
  const p = v('purchase');
  return Number.isNaN(p) ? 0 : p;
}

function versStats(l: LigneInsight): Stats {
  return {
    depense: Number(l.spend) || 0,
    achats: valeurAchat(l.actions),
    ca: valeurAchat(l.action_values),
    impressions: Number(l.impressions) || 0,
    clics: Number(l.inline_link_clicks) || 0,
    ctr: Number(l.ctr) || 0,
    cpm: Number(l.cpm) || 0,
    frequence: Number(l.frequency) || 0,
  };
}

const CHAMPS_STATS = 'spend,actions,action_values,impressions,inline_link_clicks,ctr,cpm,frequency';
const PRESETS: Record<number, string> = { 7: 'last_7d', 14: 'last_14d', 30: 'last_30d' };

function periode(jours: number) {
  return PRESETS[jours] ?? 'last_7d';
}

/** Chiffres par campagne, par ensemble ou par pub sur les `jours` derniers jours (hier compris,
 * aujourd'hui exclu). Clé = id Meta. */
export async function statsParNiveau(niveau: 'campaign' | 'adset' | 'ad', jours: number): Promise<Map<string, Stats>> {
  const { compte } = config();
  const champId = niveau === 'campaign' ? 'campaign_id' : niveau === 'adset' ? 'adset_id' : 'ad_id';
  const lignes = await lireTout<LigneInsight>(`${compte}/insights`, {
    level: niveau,
    date_preset: periode(jours),
    fields: `${champId},${CHAMPS_STATS}`,
  });
  return new Map(lignes.map((l) => [String(l[champId as keyof LigneInsight]), versStats(l)]));
}

/** Dépense et CA Meta jour par jour, pour tout le compte. */
export async function joursMeta(jours: number): Promise<JourMeta[]> {
  const { compte } = config();
  const lignes = await lireTout<LigneInsight>(`${compte}/insights`, {
    level: 'account',
    date_preset: periode(jours),
    time_increment: '1',
    fields: 'spend,actions,action_values',
  });
  return lignes
    .map((l) => ({ jour: l.date_start ?? '', depense: Number(l.spend) || 0, ca: valeurAchat(l.action_values), achats: valeurAchat(l.actions) }))
    .sort((a, b) => a.jour.localeCompare(b.jour));
}

type CampagneBrute = { id: string; name: string; status: string; effective_status: string; daily_budget?: string };
type EnsembleBrut = CampagneBrute & { campaign_id: string };
type PubBrute = { id: string; name: string; status: string; effective_status: string; adset_id: string; creative?: { thumbnail_url?: string } };

/** L'arbre campagnes → ensembles → pubs avec les chiffres de la période. On garde ce qui est actif,
 * plus ce qui est en pause mais a dépensé sur la période. */
export async function arbreMeta(jours: number): Promise<CampagneMeta[]> {
  const { compte } = config();
  const filtreStatut = JSON.stringify([{ field: 'effective_status', operator: 'IN', value: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED'] }]);
  const [campagnes, ensembles, pubs, sCamp, sEns, sPub] = await Promise.all([
    lireTout<CampagneBrute>(`${compte}/campaigns`, { fields: 'id,name,status,effective_status,daily_budget', filtering: filtreStatut }),
    lireTout<EnsembleBrut>(`${compte}/adsets`, { fields: 'id,name,status,effective_status,daily_budget,campaign_id', filtering: filtreStatut }),
    lireTout<PubBrute>(`${compte}/ads`, { fields: 'id,name,status,effective_status,adset_id,creative{thumbnail_url}', filtering: filtreStatut }),
    statsParNiveau('campaign', jours),
    statsParNiveau('adset', jours),
    statsParNiveau('ad', jours),
  ]);
  const garder = (statut: string, s: Stats | undefined) => statut === 'ACTIVE' || (s?.depense ?? 0) > 0;
  const budget = (b: string | undefined) => (b && Number(b) > 0 ? Number(b) : null);

  const pubsParEnsemble = new Map<string, PubMeta[]>();
  for (const p of pubs) {
    const stats = sPub.get(p.id) ?? STATS_VIDES;
    if (!garder(p.effective_status, stats)) continue;
    const liste = pubsParEnsemble.get(p.adset_id) ?? [];
    liste.push({ id: p.id, nom: p.name, statut: p.status, effectif: p.effective_status, miniature: p.creative?.thumbnail_url ?? null, stats });
    pubsParEnsemble.set(p.adset_id, liste);
  }
  const ensemblesParCampagne = new Map<string, EnsembleMeta[]>();
  for (const e of ensembles) {
    const stats = sEns.get(e.id) ?? STATS_VIDES;
    if (!garder(e.effective_status, stats)) continue;
    const liste = ensemblesParCampagne.get(e.campaign_id) ?? [];
    liste.push({
      id: e.id,
      nom: e.name,
      statut: e.status,
      effectif: e.effective_status,
      budgetCentimes: budget(e.daily_budget),
      stats,
      pubs: (pubsParEnsemble.get(e.id) ?? []).sort((a, b) => b.stats.depense - a.stats.depense),
    });
    ensemblesParCampagne.set(e.campaign_id, liste);
  }
  return campagnes
    .map((c) => ({
      id: c.id,
      nom: c.name,
      statut: c.status,
      effectif: c.effective_status,
      budgetCentimes: budget(c.daily_budget),
      stats: sCamp.get(c.id) ?? STATS_VIDES,
      ensembles: (ensemblesParCampagne.get(c.id) ?? []).sort((a, b) => b.stats.depense - a.stats.depense),
    }))
    .filter((c) => garder(c.effectif, c.stats))
    .sort((a, b) => Number(b.effectif === 'ACTIVE') - Number(a.effectif === 'ACTIVE') || b.stats.depense - a.stats.depense);
}

/** Valeur actuelle d'un objet Meta, lue sans cache (juste avant une modification). */
export async function lireObjetMeta(id: string): Promise<{ statut: string; budgetCentimes: number | null }> {
  const { token } = config();
  const res = await fetch(`https://graph.facebook.com/${VERSION}/${id}?fields=status,daily_budget&access_token=${token}`, { cache: 'no-store' });
  const data = (await res.json().catch(() => null)) as { status?: string; daily_budget?: string; error?: { message: string; error_user_msg?: string } } | null;
  if (!res.ok || !data || data.error) throw new Error(messageErreur(data?.error, res.status));
  return { statut: data.status ?? '', budgetCentimes: data.daily_budget && Number(data.daily_budget) > 0 ? Number(data.daily_budget) : null };
}

/** Modifie le budget par jour (centimes) ou le statut d'une campagne / d'un ensemble / d'une pub. */
export async function modifierObjetMeta(id: string, changement: { budgetCentimes: number } | { statut: StatutMeta }): Promise<void> {
  const { token } = config();
  const corps = new URLSearchParams({ access_token: token });
  if ('budgetCentimes' in changement) corps.set('daily_budget', String(Math.round(changement.budgetCentimes)));
  else corps.set('status', changement.statut);
  const res = await fetch(`https://graph.facebook.com/${VERSION}/${id}`, { method: 'POST', body: corps, cache: 'no-store' });
  const data = (await res.json().catch(() => null)) as { success?: boolean; error?: { message: string; error_user_msg?: string } } | null;
  if (!res.ok || !data || data.error || !data.success) throw new Error(messageErreur(data?.error, res.status));
}
