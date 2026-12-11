'use server';

import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { importerHistorique, synchroniserBoutiques } from '@/lib/tiktok';

export type EtatImport = { shopIndex: number; pageToken: string | null; financesFaites: boolean };

/** Une étape d'import (une page de commandes, ou les finances d'une boutique). Le client relance
 * tant que `termine` est faux — chaque appel reste court (limite de durée des fonctions Vercel). */
export async function etapeImportAction(etat: EtatImport | null) {
  await exigerAdmin();
  if (!etat) await synchroniserBoutiques();
  return importerHistorique(etat ?? undefined);
}

export type LigneMois = {
  mois: string;
  commandes: number;
  annulees: number;
  ca: number; // payé par les clients (produits + port - remises vendeur)
  verse: number; // réellement versé par TikTok (relevés)
  frais: number; // commissions + frais TikTok (négatif)
  expedition: number; // frais d'expédition facturés par TikTok (négatif)
};

export type AnalyseTikTok = {
  nbCommandes: number;
  premiere: string | null;
  derniere: string | null;
  totaux: { ca: number; verse: number; frais: number; expedition: number; panierMoyen: number; tauxAnnulation: number };
  parMois: LigneMois[];
  parPays: { pays: string; commandes: number; ca: number }[];
  produits: { titre: string; sku: string | null; quantite: number; ca: number; commandes: number }[];
};

const STATUTS_ANNULES = new Set(['CANCELLED', 'CANCEL']);

export async function chargerAnalyse(): Promise<AnalyseTikTok | null> {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const [{ data: commandes }, { data: transactions }] = await Promise.all([
    supabase.from('tiktok_commandes').select('order_id, statut, cree_le, total, pays, brut').order('cree_le'),
    supabase.from('tiktok_transactions').select('order_id, date, montant_regle, frais, frais_expedition'),
  ]);
  if (!commandes?.length) return null;

  const mois = new Map<string, LigneMois>();
  const ligneMois = (iso: string | null) => {
    const m = (iso ?? '').slice(0, 7) || 'inconnu';
    if (!mois.has(m)) mois.set(m, { mois: m, commandes: 0, annulees: 0, ca: 0, verse: 0, frais: 0, expedition: 0 });
    return mois.get(m)!;
  };
  const pays = new Map<string, { pays: string; commandes: number; ca: number }>();
  const produits = new Map<string, { titre: string; sku: string | null; quantite: number; ca: number; commandes: Set<string> }>();
  let ca = 0;
  let annulees = 0;

  for (const c of commandes) {
    const lm = ligneMois(c.cree_le);
    lm.commandes++;
    if (STATUTS_ANNULES.has(String(c.statut))) {
      lm.annulees++;
      annulees++;
      continue;
    }
    const total = Number(c.total ?? 0);
    lm.ca += total;
    ca += total;
    const p = c.pays ?? '??';
    const lp = pays.get(p) ?? { pays: p, commandes: 0, ca: 0 };
    lp.commandes++;
    lp.ca += total;
    pays.set(p, lp);
    for (const li of (c.brut?.line_items ?? []) as any[]) {
      const cle = li.sku_id ?? li.product_name;
      const e = produits.get(cle) ?? {
        titre: `${li.product_name ?? '?'}${li.sku_name ? ` — ${li.sku_name}` : ''}`,
        sku: li.seller_sku ?? null,
        quantite: 0,
        ca: 0,
        commandes: new Set<string>(),
      };
      e.quantite += Number(li.quantity ?? 1);
      e.ca += Number(li.sale_price ?? 0) * Number(li.quantity ?? 1);
      e.commandes.add(c.order_id);
      produits.set(cle, e);
    }
  }

  let verse = 0;
  let frais = 0;
  let expedition = 0;
  for (const t of transactions ?? []) {
    const lm = ligneMois(t.date);
    lm.verse += Number(t.montant_regle ?? 0);
    lm.frais += Number(t.frais ?? 0);
    lm.expedition += Number(t.frais_expedition ?? 0);
    verse += Number(t.montant_regle ?? 0);
    frais += Number(t.frais ?? 0);
    expedition += Number(t.frais_expedition ?? 0);
  }

  const valides = commandes.length - annulees;
  return {
    nbCommandes: commandes.length,
    premiere: commandes[0].cree_le,
    derniere: commandes[commandes.length - 1].cree_le,
    totaux: {
      ca,
      verse,
      frais,
      expedition,
      panierMoyen: valides ? ca / valides : 0,
      tauxAnnulation: commandes.length ? annulees / commandes.length : 0,
    },
    parMois: [...mois.values()].sort((a, b) => a.mois.localeCompare(b.mois)),
    parPays: [...pays.values()].sort((a, b) => b.ca - a.ca),
    produits: [...produits.values()]
      .map((p) => ({ titre: p.titre, sku: p.sku, quantite: p.quantite, ca: p.ca, commandes: p.commandes.size }))
      .sort((a, b) => b.ca - a.ca),
  };
}
