'use server';

import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { photosLignesShopify, type LigneCommande } from '@/lib/shopify';

export interface CommandeWebAEnvoyer {
  shopifyOrderId: number;
  nom: string;
  client: string | null;
  moyenExpedition: string | null;
  source: 'laposte' | 'sendcloud' | 'sendcloud_manuel';
  transporteur: string | null;
  lignes: LigneCommande[];
}

/** Envoi d'une seule commande (étiquette ouverte depuis le détail d'une commande). */
export async function envoyerCommandeWebUnique(
  commande: { id: number; nom: string; client: string | null; moyenExpedition: string | null; lignes: LigneCommande[] },
  source: 'laposte' | 'sendcloud',
  transporteur: string | null,
): Promise<{ envoyees: number }> {
  return envoyerCommandesWeb([
    {
      shopifyOrderId: commande.id,
      nom: commande.nom,
      client: commande.client,
      moyenExpedition: commande.moyenExpedition,
      source,
      transporteur,
      lignes: commande.lignes,
    },
  ]);
}

/** Envoie les commandes d'un lot imprimé vers l'appli Pimp It (table commandes_web, cf. migration
 * 0137) dans l'ordre du PDF, celles à faire sur Sendcloud à la main en dernier. Une commande déjà
 * envoyée n'est jamais dupliquée ni remise "à faire" (réimpression, double clic). */
export async function envoyerCommandesWeb(commandes: CommandeWebAEnvoyer[]): Promise<{ envoyees: number }> {
  if (commandes.length === 0) return { envoyees: 0 };
  const supabase = await creerClientSupabaseServeur();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const lotAt = new Date().toISOString();
  const photos = await photosLignesShopify(commandes.flatMap((c) => c.lignes));

  const lignes = commandes.map((c, i) => ({
    shopify_order_id: c.shopifyOrderId,
    nom: c.nom,
    client: c.client,
    moyen_expedition: c.moyenExpedition,
    source: c.source,
    transporteur: c.transporteur,
    lignes: c.lignes.map((l) => ({
      titre: l.titre,
      variante: l.variante,
      sku: l.sku,
      quantite: l.quantite,
      photo: (l.variantId && photos.get(`v:${l.variantId}`)) || (l.productId && photos.get(`p:${l.productId}`)) || null,
      ...(l.proprietes?.length ? { proprietes: l.proprietes } : {}),
    })),
    lot_at: lotAt,
    ordre: c.source === 'sendcloud_manuel' ? 100000 + i : i,
    // « À faire sur Sendcloud » : n'apparaît dans l'appli qu'une fois l'étiquette imprimée sur
    // Sendcloud (suivi remonté sur Shopify), cf. fonction Supabase suivi-commandes-web.
    en_attente_suivi: c.source === 'sendcloud_manuel',
    envoyee_par: user?.id ?? null,
  }));

  const { data, error } = await supabase
    .from('commandes_web')
    .upsert(lignes, { onConflict: 'shopify_order_id', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(error.message);
  return { envoyees: data?.length ?? 0 };
}

export interface PreparationCommandeWeb {
  statut: 'a_faire' | 'faite';
  faiteParNom: string | null;
  faiteAt: string | null;
}

/** Statut de préparation dans l'appli (Stock > Local > Commandes web) de chaque commande déjà
 * envoyée — affiché dans la liste du Hub : "Préparée par X" / "À préparer". */
export async function chargerPreparationsCommandesWeb(): Promise<[number, PreparationCommandeWeb][]> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('commandes_web')
    .select('shopify_order_id, statut, faite_at, faite_par_profil:profiles!commandes_web_faite_par_fkey(nom_complet)');
  if (error) return [];
  return (
    data as unknown as {
      shopify_order_id: number;
      statut: 'a_faire' | 'faite';
      faite_at: string | null;
      faite_par_profil: { nom_complet: string } | null;
    }[]
  ).map((l) => [Number(l.shopify_order_id), { statut: l.statut, faiteParNom: l.faite_par_profil?.nom_complet ?? null, faiteAt: l.faite_at }]);
}
