import { proposerTaches, type NouvelleTache } from '@/lib/agent';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { appelTikTok } from '@/lib/tiktok';

/** Affiliation TikTok (objectif « l'assistant qui fait tout », 2026-12-11).
 *
 * LECTURE SEULE : on cherche des créateurs et on lit les collaborations / ventes affiliées. Aucune
 * invitation n'est envoyée et aucune collaboration n'est créée ici : l'assistant prépare des
 * invitations en tâches « à valider » (page /assistant).
 *
 * Les chemins de l'API Affiliate Seller viennent de la liste des opérations publiée par TikTok
 * (versions 2024). La doc complète n'est visible que dans le Partner Center : le bouton « Tester
 * l'API » de la page Créateurs appelle chaque chemin et affiche la réponse exacte de TikTok, pour
 * ajuster ici sans deviner. TikTok réserve parfois ces API à certains marchés : si l'Europe est
 * refusée, le test l'affichera. */
export const CHEMINS_AFFILIE = {
  rechercheCreateurs: { methode: 'POST' as const, chemin: '/affiliate_seller/202406/marketplace_creators/search' },
  collaborationsCiblees: { methode: 'POST' as const, chemin: '/affiliate_seller/202409/target_collaborations/search' },
  produitsCollabOuverte: { methode: 'POST' as const, chemin: '/affiliate_seller/202405/open_collaborations/products/search' },
  commandesAffiliees: { methode: 'POST' as const, chemin: '/affiliate_seller/202410/orders/search' },
};

type Boutique = { shop_id: string; shop_cipher: string | null; region: string | null; nom: string | null };

async function boutiquesTikTok(): Promise<Boutique[]> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase.from('tiktok_boutiques').select('shop_id, shop_cipher, region, nom');
  if (error) throw new Error(error.message);
  return (data ?? []) as Boutique[];
}

async function boutique(region: string): Promise<Boutique> {
  const b = (await boutiquesTikTok()).find((x) => (x.region ?? '').toUpperCase() === region.toUpperCase());
  if (!b) throw new Error(`Pas de boutique TikTok autorisée pour ${region}.`);
  return b;
}

export type ResultatTest = { nom: string; chemin: string; ok: boolean; detail: string };

/** Appelle chaque chemin Affiliate en lecture (1 page de 5) et renvoie la réponse ou l'erreur exacte. */
export async function testerApiAffilie(region = 'FR'): Promise<ResultatTest[]> {
  const b = await boutique(region);
  const resultats: ResultatTest[] = [];
  for (const [nom, { methode, chemin }] of Object.entries(CHEMINS_AFFILIE)) {
    try {
      const data = await appelTikTok(methode, chemin, { shopCipher: b.shop_cipher, query: { page_size: 5 }, corps: {} });
      resultats.push({ nom, chemin, ok: true, detail: JSON.stringify(data).slice(0, 600) });
    } catch (e) {
      resultats.push({ nom, chemin, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return resultats;
}

export type FiltresCreateurs = {
  region: string;
  motCle?: string;
  abonnesMin?: number;
  abonnesMax?: number;
  pageToken?: string;
};

/** Lit un nombre quelle que soit sa forme (nombre, texte, fourchette { minimum_amount } …). */
function nombre(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v.replace(/[^\d.]/g, '')) || null;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return nombre(o.amount ?? o.minimum_amount ?? o.min ?? o.value ?? o.lower_bound);
  }
  return null;
}

/** Normalise un créateur renvoyé par TikTok (les noms de champs varient selon les versions). */
function normaliser(c: Record<string, unknown>, region: string) {
  const id = String(c.creator_user_id ?? c.user_id ?? c.creator_id ?? c.id ?? '');
  const pseudo = (c.username ?? c.handle ?? c.unique_id ?? null) as string | null;
  const abonnes = nombre(c.follower_count ?? c.followers ?? c.follower_cnt);
  const gmv = nombre(c.gmv ?? c.gmv_range ?? c.gpm ?? c.sales_gmv);
  const ventes = nombre(c.units_sold ?? c.units_sold_range ?? c.sold_count);
  const vues = nombre(c.avg_ec_video_view_count ?? c.video_avg_view_count ?? c.avg_video_views);
  const cats = (c.category_ids ?? c.categories ?? c.top_categories) as unknown;
  // Score simple : ventes générées d'abord, puis audience (log pour ne pas écraser les petits créateurs).
  const score = (gmv ?? 0) / 100 + Math.log10((abonnes ?? 0) + 1) * 2 + Math.log10((vues ?? 0) + 1);
  return {
    createur_id: id,
    region,
    pseudo,
    nom: (c.nickname ?? c.display_name ?? null) as string | null,
    abonnes,
    gmv,
    ventes_unites: ventes,
    vues_moyennes: vues,
    categories: Array.isArray(cats) ? cats.map((x) => (typeof x === 'object' && x ? String((x as { name?: unknown }).name ?? JSON.stringify(x)) : String(x))) : null,
    avatar: ((c.avatar as { url?: string } | undefined)?.url ?? c.avatar_url ?? null) as string | null,
    score: Math.round(score * 100) / 100,
    brut: c,
    vu_le: new Date().toISOString(),
  };
}

/** Cherche des créateurs sur la marketplace TikTok et les enregistre (tiktok_createurs). */
export async function chercherCreateurs(f: FiltresCreateurs) {
  const b = await boutique(f.region);
  const corps: Record<string, unknown> = {};
  if (f.motCle) corps.keyword = f.motCle;
  if (f.abonnesMin || f.abonnesMax) {
    corps.follower_demographics = { count_range: { count_ge: f.abonnesMin ?? 0, count_le: f.abonnesMax ?? 100_000_000 } };
  }
  const data = await appelTikTok<Record<string, unknown>>(
    CHEMINS_AFFILIE.rechercheCreateurs.methode,
    CHEMINS_AFFILIE.rechercheCreateurs.chemin,
    { shopCipher: b.shop_cipher, query: { page_size: 20, page_token: f.pageToken }, corps },
  );
  const liste = ((data.creators ?? data.creator_list ?? data.list ?? []) as Record<string, unknown>[])
    .map((c) => normaliser(c, f.region))
    .filter((c) => c.createur_id);
  if (liste.length) {
    const supabase = await creerClientSupabaseServeur();
    const { error } = await supabase.from('tiktok_createurs').upsert(liste, { onConflict: 'createur_id,region' });
    if (error) throw new Error(error.message);
  }
  return { nb: liste.length, suivant: (data.next_page_token as string | undefined) || null };
}

const LANGUE_PAR_REGION: Record<string, keyof typeof MESSAGES> = {
  FR: 'fr', BE: 'fr', DE: 'de', AT: 'de', ES: 'es', IT: 'it', PT: 'pt', NL: 'nl',
};

/** Modèles d'invitation (en attendant de brancher Claude pour personnaliser chaque message). */
const MESSAGES = {
  fr: (p: string, com: number) =>
    `Salut ${p} ! On est Pimp-It, la marque de pin's pour Crocs et Clogs (packs pays, Lettres, Chiffres…). On adore ton contenu et on pense que nos pin's plairaient à ta communauté. On te propose ${com} % de commission sur chaque vente + un échantillon offert pour tourner une vidéo. Partant(e) ?`,
  de: (p: string, com: number) =>
    `Hi ${p}! Wir sind Pimp-It, die Marke für Pins für Crocs und Clogs. Uns gefällt dein Content sehr – unsere Pins würden deiner Community gefallen. Wir bieten dir ${com} % Provision pro Verkauf + ein Gratis-Muster für ein Video. Hast du Lust?`,
  es: (p: string, com: number) =>
    `¡Hola ${p}! Somos Pimp-It, la marca de pins para Crocs y zuecos. Nos encanta tu contenido y creemos que a tu comunidad le gustarán nuestros pins. Te ofrecemos un ${com} % de comisión por venta + una muestra gratis para grabar un vídeo. ¿Te apuntas?`,
  it: (p: string, com: number) =>
    `Ciao ${p}! Siamo Pimp-It, il brand di spille per Crocs e zoccoli. Adoriamo i tuoi contenuti e pensiamo che le nostre spille piacerebbero alla tua community. Ti offriamo il ${com} % di commissione su ogni vendita + un campione gratuito per un video. Ci stai?`,
  pt: (p: string, com: number) =>
    `Olá ${p}! Somos a Pimp-It, a marca de pins para Crocs e socas. Adoramos o teu conteúdo e achamos que a tua comunidade vai gostar dos nossos pins. Oferecemos ${com} % de comissão por venda + uma amostra grátis para gravares um vídeo. Alinhas?`,
  nl: (p: string, com: number) =>
    `Hoi ${p}! Wij zijn Pimp-It, het merk van pins voor Crocs en klompen. We vinden je content top en denken dat je community onze pins leuk vindt. We bieden ${com} % commissie per verkoop + een gratis sample voor een video. Doe je mee?`,
};

/** Commission proposée (TIKTOK-STRATEGIE.md : 20–25 % sur les packs) — jamais appliquée ici. */
export const COMMISSION_PROPOSEE = 20;

/** Prépare jusqu'à `nb` invitations « à valider » pour les meilleurs créateurs pas encore proposés. */
export async function preparerInvitations(region: string, nb = 20) {
  const supabase = await creerClientSupabaseServeur();
  const { data: deja } = await supabase
    .from('agent_taches')
    .select('cle_unique')
    .eq('type', 'invitation_createur')
    .like('cle_unique', `createur:${region}:%`);
  const exclus = new Set((deja ?? []).map((d) => d.cle_unique));
  const { data: createurs, error } = await supabase
    .from('tiktok_createurs')
    .select('createur_id, region, pseudo, nom, abonnes, gmv, vues_moyennes, score')
    .eq('region', region)
    .order('score', { ascending: false, nullsFirst: false })
    .limit(nb * 5);
  if (error) throw new Error(error.message);
  const langue = LANGUE_PAR_REGION[region] ?? 'fr';
  const taches: NouvelleTache[] = (createurs ?? [])
    .filter((c) => !exclus.has(`createur:${region}:${c.createur_id}`))
    .slice(0, nb)
    .map((c, i) => {
      const nomAffiche = c.nom || c.pseudo || 'toi';
      return {
        type: 'invitation_createur',
        titre: `Inviter ${c.pseudo ? '@' + c.pseudo : nomAffiche} (${region})`,
        resume: `${(c.abonnes ?? 0).toLocaleString('fr-FR')} abonnés · ventes générées ${c.gmv ? Math.round(c.gmv) + ' €' : 'inconnues'}`,
        priorite: 100 - i,
        source: 'tiktok-affilie',
        cle_unique: `createur:${region}:${c.createur_id}`,
        contenu: {
          createur_id: c.createur_id,
          pseudo: c.pseudo,
          region,
          abonnes: c.abonnes,
          ventes_generees: c.gmv,
          vues_moyennes: c.vues_moyennes,
          commission: COMMISSION_PROPOSEE,
          message: MESSAGES[langue](nomAffiche, COMMISSION_PROPOSEE),
        },
      };
    });
  return proposerTaches(taches);
}

/** Pour la page : créateurs enregistrés, meilleurs d'abord. */
export async function listerCreateurs(region?: string, limite = 200) {
  const supabase = await creerClientSupabaseServeur();
  let q = supabase
    .from('tiktok_createurs')
    .select('createur_id, region, pseudo, nom, abonnes, gmv, ventes_unites, vues_moyennes, avatar, score, vu_le')
    .order('score', { ascending: false, nullsFirst: false })
    .limit(limite);
  if (region) q = q.eq('region', region);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function regionsTikTok(): Promise<string[]> {
  return (await boutiquesTikTok()).map((b) => (b.region ?? '').toUpperCase()).filter(Boolean);
}
