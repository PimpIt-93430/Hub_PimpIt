import type { SupabaseClient } from '@supabase/supabase-js';

import type { ArticleMail } from './mails-rendu';
import { shopifyGraphQL } from './shopify';

/** Paniers abandonnés (2026-12-18, copie de l'automatisme Brevo « Panier abandonné ») :
 *   2 h après le panier → panier_1 ; 1 jour plus tard → panier_2 (-15 %) ; 2 jours plus tard → panier_3.
 * Chaque mail est annulé si la personne a commandé entre-temps (cf. traiterFile). Une même
 * adresse ne recommence la série qu'après 7 jours (comme Brevo). On n'écrit qu'aux personnes qui
 * ont accepté les mails : abonné non désinscrit, ou client Shopify inscrit au marketing.
 * Shopify ne donne l'adresse du panier qu'avec le droit read_customers sur l'appli « Pimp-It Admin ». */

const HEURE = 3_600_000;
const ETAPES = [
  { modele: 'panier_1', apres: 2 * HEURE },
  { modele: 'panier_2', apres: 26 * HEURE },
  { modele: 'panier_3', apres: 74 * HEURE },
];
const BOUTIQUE = 'https://pimp-it.store';

type Panier = {
  id: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  abandonedCheckoutUrl: string;
  customer: { email: string | null; firstName: string | null; emailMarketingConsent: { marketingState: string } | null } | null;
  lineItems: { nodes: { title: string; originalUnitPriceSet: { shopMoney: { amount: string } }; image: { url: string } | null; product: { handle: string } | null }[] };
};

const prix = (s: string) => Number(s).toFixed(2).replace('.', ',');

export async function detecterPaniers(supabase: SupabaseClient) {
  const bilan = { vus: 0, series: 0, ignores: 0 };
  // Paniers modifiés dans les 24 dernières heures (au premier passage, on ne relance pas les vieux).
  const depuis = new Date(Date.now() - 24 * HEURE).toISOString();
  const r = await shopifyGraphQL<{ abandonedCheckouts: { nodes: Panier[] } }>(
    `query($q: String!) { abandonedCheckouts(first: 100, reverse: true, sortKey: CREATED_AT, query: $q) { nodes {
      id createdAt updatedAt completedAt abandonedCheckoutUrl
      customer { email firstName emailMarketingConsent { marketingState } }
      lineItems(first: 3) { nodes { title originalUnitPriceSet { shopMoney { amount } } image { url } product { handle } } }
    } } }`,
    { q: `updated_at:>='${depuis}'` },
  );

  for (const p of r.abandonedCheckouts.nodes) {
    bilan.vus++;
    const email = p.customer?.email?.trim().toLowerCase();
    if (p.completedAt || !email || !p.lineItems.nodes.length) {
      bilan.ignores++;
      continue;
    }
    const numero = p.id.split('/').pop();
    const { count: dejaCePanier } = await supabase
      .from('mail_envois')
      .select('id', { count: 'exact', head: true })
      .eq('cle_unique', `panier:${numero}:1`);
    if (dejaCePanier) continue;
    // 7 jours sans nouvelle série pour la même adresse.
    const { count: serieRecente } = await supabase
      .from('mail_envois')
      .select('id', { count: 'exact', head: true })
      .eq('email', email)
      .eq('modele', 'panier_1')
      .gte('cree_le', new Date(Date.now() - 7 * 24 * HEURE).toISOString());
    if (serieRecente) {
      bilan.ignores++;
      continue;
    }

    let { data: ab } = await supabase.from('mail_abonnes').select('id, desinscrit_le, rebond_le').eq('email', email).maybeSingle();
    const inscritShopify = p.customer?.emailMarketingConsent?.marketingState === 'SUBSCRIBED';
    if (!ab && inscritShopify) {
      const { data: cree } = await supabase
        .from('mail_abonnes')
        .insert({
          email,
          prenom: p.customer?.firstName ?? null,
          source: 'shopify-panier',
          consentement_texte: 'Client Shopify inscrit au marketing (panier abandonné)',
        })
        .select('id, desinscrit_le, rebond_le')
        .single();
      ab = cree;
    }
    if (!ab || ab.desinscrit_le || ab.rebond_le) {
      bilan.ignores++;
      continue;
    }

    const articles: ArticleMail[] = p.lineItems.nodes.map((l) => ({
      nom: l.title,
      prix: prix(l.originalUnitPriceSet.shopMoney.amount),
      image: l.image?.url ?? '',
      url: l.product ? `${BOUTIQUE}/products/${l.product.handle}` : p.abandonedCheckoutUrl,
    }));
    const base = new Date(p.updatedAt).getTime();
    const { error } = await supabase.from('mail_envois').upsert(
      ETAPES.map((e, i) => ({
        abonne_id: ab!.id,
        email,
        modele: e.modele,
        planifie_pour: new Date(base + e.apres).toISOString(),
        cle_unique: `panier:${numero}:${i + 1}`,
        donnees: { panier_url: p.abandonedCheckoutUrl, articles, depuis: p.createdAt },
      })),
      { onConflict: 'cle_unique', ignoreDuplicates: true },
    );
    if (error) throw new Error(`Panier ${numero} : ${error.message}`);
    bilan.series++;
  }
  return bilan;
}
