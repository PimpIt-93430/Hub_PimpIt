'use server';

import { calculerClassificationCommandes, type ClassificationCommande } from '@/lib/classification-produits';
import { commandesShopifyHistorique } from '@/lib/commandes-shopify-cache';
import { calculerPoidsCommandes } from '@/lib/poids-commandes';
import type { CommandeShopify } from '@/lib/shopify';

/** Deuxième temps du chargement de l'écran Commandes Shopify (2026-12-18) : l'historique (commandes
 * déjà traitées, plus anciennes que la limite), avec leur poids et leur classification léger/lourd
 * comme pour les commandes du premier temps (cf. page.tsx). */
export async function chargerHistoriqueCommandes(limiteHistoriqueIso: string): Promise<{
  commandes: CommandeShopify[];
  poids: [number, number][];
  classification: [number, ClassificationCommande][];
}> {
  const commandes = await commandesShopifyHistorique(limiteHistoriqueIso);
  const [poids, classification] = await Promise.all([calculerPoidsCommandes(commandes), calculerClassificationCommandes(commandes)]);
  return { commandes, poids: [...poids], classification: [...classification] };
}
