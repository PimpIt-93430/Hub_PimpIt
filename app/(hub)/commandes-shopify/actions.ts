'use server';

import { revalidatePath } from 'next/cache';

import type { RegleLivraison } from '@/lib/regles-livraison';
import {
  annulerEnvoi,
  chercherPointsRelais,
  creerEtiquetteEnvoi,
  listerOptionsExpedition,
  nomTransporteurShopify,
  recupererEnvoi,
  recupererPointEtCarrierCommande,
  recupererPointRelais,
  recupererRaisonEchecEnvoi,
  type Envoi,
  type OptionExpedition,
  type PointEtCarrierConnu,
  type PointRelais,
  type SendcloudAddress,
} from '@/lib/sendcloud';
import {
  chargerExpeditionSendcloudPourCommande,
  chargerEtiquettesSendcloudRecentes,
  compterExpeditionsSendcloudPourCommande,
  enregistrerExpeditionSendcloud,
  rafraichirStatutsExpeditionsSendcloud,
  type ExpeditionSendcloud,
} from '@/lib/expeditions-sendcloud';
import {
  chargerEtiquettesLaPosteRecentes,
  chargerExpeditionLaPostePourCommande,
  chargerHistoriqueExpeditionLaPoste,
  enregistrerExpeditionLaPoste,
  marquerExpeditionLaPosteAnnulee,
  marquerExpeditionLaPosteFulfillment,
  type ExpeditionLaPoste,
} from '@/lib/expeditions-laposte';
import { annulerEtiquetteLettre, creerEtiquetteLettre, type AdresseLaPoste, type ProduitLettre } from '@/lib/laposte';
import {
  annulerFulfillmentShopify,
  commandesEnSuspens,
  creerFulfillmentShopify,
  remplacerSuiviDernierFulfillmentShopify,
  listerPossibilitesExpedition,
  type LigneCommande,
  type PossibiliteExpedition,
} from '@/lib/shopify';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/* Déduction du stock pin's à la création d'étiquette retirée le 2026-12-02 (demande utilisateur :
 * "enlève la déduction du stock") — elle ralentissait chaque étiquette et n'était pas sûre en
 * création parallèle (lecture puis écriture du stock). */

export async function chargerPossibilitesExpedition(): Promise<PossibiliteExpedition[]> {
  return listerPossibilitesExpedition();
}

// ---- Règles de livraison (cf. retour utilisateur du 2026-09-14 : "il faut que celle que j'ai mis
// pour moi sur cet ordinateur soit les mêmes règles pour tous les profils et tous les ordinateurs")
// — partagées en base (table regles_livraison) plutôt que dans le localStorage de chaque
// navigateur, cf. lib/regles-livraison.ts pour le type et la logique de matching (inchangés). ----

export async function chargerReglesLivraisonAction(): Promise<RegleLivraison[]> {
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('regles_livraison')
    .select('id, moyen_expedition, poids, destination, transporteur, code, pays')
    .order('moyen_expedition');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    moyenExpedition: r.moyen_expedition,
    poids: r.poids,
    destination: r.destination,
    transporteur: r.transporteur,
    code: r.code,
    pays: r.pays ?? '',
  }));
}

/** Remplace toute la liste — plus simple qu'un diff pour une poignée de lignes (cf.
 * ReglesLivraisonPanel.tsx, une seule règle change à la fois mais toujours resauvegardée en
 * entier, même principe que côté localStorage avant). */
export async function enregistrerReglesLivraison(regles: RegleLivraison[]): Promise<void> {
  const supabase = await creerClientSupabaseServeur();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('Non connecté.');

  const { error: eDelete } = await supabase.from('regles_livraison').delete().not('id', 'is', null);
  if (eDelete) throw new Error(eDelete.message);

  if (regles.length > 0) {
    const { error: eInsert } = await supabase.from('regles_livraison').insert(
      regles.map((r) => ({
        id: r.id,
        moyen_expedition: r.moyenExpedition,
        poids: r.poids,
        destination: r.destination,
        transporteur: r.transporteur,
        code: r.code,
        pays: r.pays ?? '',
        created_by: user.id,
      })),
    );
    if (eInsert) throw new Error(eInsert.message);
  }

  revalidatePath('/commandes-shopify');
}

/** Commandes (parmi celles données) dont le fulfillment order est ON_HOLD côté Shopify — cf.
 * lib/shopify.ts commandesEnSuspens, retour utilisateur du 2026-09-05. À vérifier avant de proposer
 * une commande "pas encore créée"/"partielle" à la création (panneau seul ou en masse) : tant
 * qu'elle est suspendue côté Shopify, ne jamais tenter de créer une étiquette dessus. */
export async function verifierCommandesEnSuspens(commandeShopifyIds: number[]): Promise<number[]> {
  return [...(await commandesEnSuspens(commandeShopifyIds))];
}

/** Offres d'expédition disponibles pour une destination/un poids précis, prix en direct (cf.
 * discussion 2026-08-29 : remplace lib/boxtal-tarifs.ts, plus de grille statique à maintenir).
 *
 * DOIT rester une server action (fichier 'use server') : lib/sendcloud.ts lit
 * SENDCLOUD_SECRET_KEY (secret serveur, jamais inliné côté client) et appelle
 * https://panel.sendcloud.sc en cross-origin — appelé depuis le navigateur ça échoue toujours
 * silencieusement ("Failed to fetch", clé absente + pas de CORS), jamais une vraie absence
 * d'offre. Bug découvert le 2026-09-05 : expedition-commun.ts meilleureOffre() important et
 * appelant listerOptionsExpedition() directement depuis des composants 'use client' — aucune
 * règle de livraison Sendcloud n'a donc jamais pu matcher en pratique, cf. shippingOptionCode
 * ci-dessous ajouté pour que meilleureOffre() puisse passer par cette action à la place. */
export async function chargerOptionsExpedition(params: {
  fromAddress: SendcloudAddress;
  toAddress: SendcloudAddress;
  poidsKg: number;
  shippingOptionCode?: string;
}): Promise<OptionExpedition[]> {
  return listerOptionsExpedition(params);
}

/** Options disponibles pour le compte (cf. ReglesLivraisonPanel.tsx, PanneauCodesTransporteurs.tsx)
 * — pas d'endpoint "liste tous les codes" indépendant d'une adresse côté Sendcloud, donc interrogé
 * avec l'adresse expéditeur réelle et une destination représentative : suffisant pour lister les
 * codes/transporteurs disponibles sur le compte, même si le prix affiché ne reflète pas toutes les
 * destinations réelles. Deux destinations possibles (cf. retour utilisateur du 2026-09-04, commande
 * #26963 : un code domestique FR comme "colissimo:home/fr" ne dessert pas l'étranger, et
 * inversement un code international comme "colissimo:international/home_delivery" n'apparaît pas
 * dans une recherche vers une destination FR) : `zone` sélectionne laquelle interroger, pour que le
 * panneau de règles puisse proposer les bons codes selon la zone de la règle éditée. */
export async function chargerOptionsExpeditionCompte(
  fromAddress: SendcloudAddress,
  zone: 'france' | 'international' = 'france',
): Promise<OptionExpedition[]> {
  const toAddress: SendcloudAddress =
    zone === 'france'
      ? { name: '—', addressLine1: '1 rue de Rivoli', postalCode: '75001', city: 'Paris', countryIsoCode: 'FR' }
      : { name: '—', addressLine1: 'Rue Julien Mullie 60', postalCode: '7711', city: 'Mouscron', countryIsoCode: 'BE' };
  return listerOptionsExpedition({ fromAddress, toAddress, poidsKg: 0.2 });
}

/** Adresse représentative (capitale) par pays — pour lister les offres Sendcloud réellement
 * disponibles vers CE pays dans une règle par pays (cf. retour utilisateur du 2026-12-10). */
const ADRESSES_PAYS: Record<string, { addressLine1: string; postalCode: string; city: string }> = {
  DE: { addressLine1: 'Unter den Linden 1', postalCode: '10117', city: 'Berlin' },
  AT: { addressLine1: 'Stephansplatz 1', postalCode: '1010', city: 'Wien' },
  BE: { addressLine1: 'Rue de la Loi 16', postalCode: '1000', city: 'Bruxelles' },
  BG: { addressLine1: 'Vitosha 1', postalCode: '1000', city: 'Sofia' },
  CY: { addressLine1: 'Makariou 1', postalCode: '1065', city: 'Nicosia' },
  HR: { addressLine1: 'Ilica 1', postalCode: '10000', city: 'Zagreb' },
  DK: { addressLine1: 'Strøget 1', postalCode: '1160', city: 'København' },
  ES: { addressLine1: 'Calle Mayor 1', postalCode: '28013', city: 'Madrid' },
  EE: { addressLine1: 'Viru 1', postalCode: '10140', city: 'Tallinn' },
  FI: { addressLine1: 'Mannerheimintie 1', postalCode: '00100', city: 'Helsinki' },
  GR: { addressLine1: 'Ermou 1', postalCode: '10563', city: 'Athina' },
  GP: { addressLine1: '1 rue Frébault', postalCode: '97110', city: 'Pointe-à-Pitre' },
  GF: { addressLine1: '1 rue Lallouette', postalCode: '97300', city: 'Cayenne' },
  HU: { addressLine1: 'Váci utca 1', postalCode: '1052', city: 'Budapest' },
  IE: { addressLine1: "1 O'Connell Street", postalCode: 'D01 F5P2', city: 'Dublin' },
  IT: { addressLine1: 'Via del Corso 1', postalCode: '00186', city: 'Roma' },
  RE: { addressLine1: '1 rue de Paris', postalCode: '97400', city: 'Saint-Denis' },
  LV: { addressLine1: 'Brīvības 1', postalCode: '1050', city: 'Rīga' },
  LT: { addressLine1: 'Gedimino 1', postalCode: '01103', city: 'Vilnius' },
  LU: { addressLine1: 'Grand-Rue 1', postalCode: '1661', city: 'Luxembourg' },
  MT: { addressLine1: 'Republic Street 1', postalCode: 'VLT 1110', city: 'Valletta' },
  MQ: { addressLine1: '1 rue Victor Hugo', postalCode: '97200', city: 'Fort-de-France' },
  YT: { addressLine1: '1 rue du Commerce', postalCode: '97600', city: 'Mamoudzou' },
  MC: { addressLine1: 'Boulevard des Moulins 1', postalCode: '98000', city: 'Monaco' },
  NO: { addressLine1: 'Karl Johans gate 1', postalCode: '0154', city: 'Oslo' },
  NL: { addressLine1: 'Damrak 1', postalCode: '1012 LG', city: 'Amsterdam' },
  PL: { addressLine1: 'Nowy Świat 1', postalCode: '00-496', city: 'Warszawa' },
  PT: { addressLine1: 'Rua Augusta 1', postalCode: '1100-048', city: 'Lisboa' },
  CZ: { addressLine1: 'Václavské náměstí 1', postalCode: '11000', city: 'Praha' },
  RO: { addressLine1: 'Calea Victoriei 1', postalCode: '010061', city: 'București' },
  GB: { addressLine1: '1 Oxford Street', postalCode: 'W1D 1AN', city: 'London' },
  SK: { addressLine1: 'Obchodná 1', postalCode: '81106', city: 'Bratislava' },
  SI: { addressLine1: 'Čopova 1', postalCode: '1000', city: 'Ljubljana' },
  SE: { addressLine1: 'Drottninggatan 1', postalCode: '11151', city: 'Stockholm' },
  CH: { addressLine1: 'Bahnhofstrasse 1', postalCode: '8001', city: 'Zürich' },
};

export async function chargerOptionsExpeditionPays(fromAddress: SendcloudAddress, pays: string): Promise<OptionExpedition[]> {
  const adresse = ADRESSES_PAYS[pays];
  if (!adresse) return [];
  return listerOptionsExpedition({ fromAddress, toAddress: { name: '—', ...adresse, countryIsoCode: pays }, poidsKg: 0.2 });
}

/** Points relais disponibles autour de l'adresse du destinataire — utilisé seulement en secours
 * (cf. lib/sendcloud.ts chercherPointsRelais) : normalement le point du client est déjà connu via
 * chargerPointEtCarrierConnu ci-dessous. */
export async function chargerPointsRelais(
  adresse: { street: string; city: string; postalCode: string; countryIsoCode: string },
  carrierCode?: string,
): Promise<PointRelais[]> {
  return chercherPointsRelais(adresse, carrierCode);
}

/** Point relais + offre déjà connus par Sendcloud pour cette commande (cf. discussion 2026-08-29 :
 * captés par son propre sélecteur post-achat) — remplace chargerPointRelaisSendcloud (lecture d'un
 * metafield Shopify écrit par l'ancien module Sendcloud checkout) par une lecture directe côté
 * Sendcloud, plus de conversion de code entre deux systèmes. */
export async function chargerPointEtCarrierConnu(orderNumber: string): Promise<PointEtCarrierConnu | null> {
  return recupererPointEtCarrierCommande(orderNumber);
}

/** Détail (nom/adresse) d'un point relais déjà connu par son id Sendcloud — cf.
 * chargerPointEtCarrierConnu, qui ne renvoie que l'id. */
export async function chargerDetailPointRelais(id: number): Promise<PointRelais> {
  return recupererPointRelais(id);
}

export interface ParamsCreerEtiquette {
  shippingOptionCode: string;
  fromAddress: SendcloudAddress;
  toAddress: SendcloudAddress;
  poidsKg: number;
  dimensionsCm?: { longueur: number; largeur: number; hauteur: number };
  totalCommande?: { value: number; devise: string };
  pointRelaisId?: number;
  /** Id + nom de la commande Shopify — sert uniquement à enregistrer le lien vers l'envoi Sendcloud
   * pour le suivi de livraison automatique, pas envoyé à Sendcloud (order_number l'est séparément). */
  commandeShopifyId: number;
  commandeNom: string;
  /** Lignes de la commande — plus utilisées ici depuis le retrait de la déduction du stock (2026-12-02). */
  lignes: Pick<LigneCommande, 'sku' | 'quantite'>[];
}

/** Crée un envoi Sendcloud RÉEL (facturé) puis récupère son étiquette. Appelé uniquement depuis un
 * clic explicite de confirmation côté client (PanneauExpedition.tsx). */
export async function creerEtiquette(
  params: ParamsCreerEtiquette,
): Promise<{ envoi: Envoi; etiquetteUrl: string | null; fulfillmentShopifyId: string | null }> {
  // Sendcloud refuse (409 Conflict) une deuxième création avec le même external_reference_id, même
  // si le premier envoi a depuis été annulé — sans ça, "Un problème avec ce colis ? Créer une
  // nouvelle étiquette" (cf. PanneauExpedition.tsx) resterait bloqué en boucle après une annulation
  // légitime (cf. retour utilisateur du 2026-09-09, commande #26800). order_number reste inchangé
  // (juste informatif côté Sendcloud) — seul external_reference_id, qui porte la contrainte
  // d'unicité, est suffixé à partir de la 2ᵉ tentative.
  const nombreTentatives = await compterExpeditionsSendcloudPourCommande(params.commandeShopifyId);
  const referenceExterne = nombreTentatives > 0 ? `${params.commandeNom}-r${nombreTentatives + 1}` : params.commandeNom;

  // creerEtiquetteEnvoi lève désormais si Sendcloud a créé (et facturé) l'envoi mais rejeté
  // l'annonce au transporteur (cf. lib/sendcloud.ts, incident du 2026-09-14) — laissé remonter tel
  // quel : PanneauExpedition.tsx/PanneauImpressionMasse.tsx affichent déjà l'échec à l'utilisateur.
  const envoi = await creerEtiquetteEnvoi({
    shippingOptionCode: params.shippingOptionCode,
    fromAddress: params.fromAddress,
    toAddress: params.toAddress,
    poidsKg: params.poidsKg,
    dimensionsCm: params.dimensionsCm,
    orderNumber: params.commandeNom,
    externalReferenceId: referenceExterne,
    totalCommande: params.totalCommande,
    pointRelaisId: params.pointRelaisId,
  });
  console.log(`[commandes-shopify] Étiquette Sendcloud ${envoi.id} confirmée pour ${params.commandeNom}`);

  // Cf. discussion 2026-08-29 : l'envoi est déjà créé et FACTURÉ au-dessus — un échec dans tout ce
  // qui suit (création du fulfillment Shopify, décrément du stock) ne doit jamais faire remonter
  // d'erreur qui donnerait l'impression que toute l'opération a échoué (même leçon que pour
  // Boxtal, incident #26586).
  let fulfillmentShopifyId: string | null = null;
  try {
    const fulfillment = await creerFulfillmentShopify({
      commandeShopifyId: params.commandeShopifyId,
      trackingNumber: envoi.trackingNumber,
      trackingUrl: envoi.trackingUrl,
      // Nom du transporteur indispensable pour TikTok Shop (mappage), cf. lib/sendcloud.ts.
      trackingCompany: nomTransporteurShopify(params.shippingOptionCode),
    });
    fulfillmentShopifyId = fulfillment.fulfillmentId;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message === 'Aucun fulfillment order ouvert pour cette commande') {
      // Commande déjà expédiée : nouvelle étiquette de remplacement → on remplace le suivi sur
      // Shopify (cf. lib/shopify.ts remplacerSuiviDernierFulfillmentShopify, demande du
      // 2026-12-16). fulfillmentShopifyId reste null : annuler cette étiquette ne doit pas annuler
      // l'expédition d'origine.
      try {
        await remplacerSuiviDernierFulfillmentShopify({
          commandeShopifyId: params.commandeShopifyId,
          trackingNumber: envoi.trackingNumber,
          trackingUrl: envoi.trackingUrl,
          trackingCompany: nomTransporteurShopify(params.shippingOptionCode),
        });
        console.log(`[commandes-shopify] Suivi Shopify remplacé pour ${params.commandeNom} (${envoi.trackingNumber})`);
      } catch (e2) {
        console.warn(`Remplacement du suivi Shopify échoué pour ${params.commandeNom}:`, e2 instanceof Error ? e2.message : e2);
      }
    } else {
      console.warn(`Fulfillment Shopify échoué pour ${params.commandeNom}:`, message);
    }
  }


  await enregistrerExpeditionSendcloud({
    commandeShopifyId: params.commandeShopifyId,
    commandeNom: params.commandeNom,
    sendcloudShipmentId: envoi.id,
    fulfillmentShopifyId,
  });

  return { envoi, etiquetteUrl: `/api/etiquette-sendcloud/${envoi.parcelId}`, fulfillmentShopifyId };
}

/** Annule un envoi Sendcloud créé par erreur — et le fulfillment Shopify associé s'il y en a un
 * (cf. incident du 2026-09-14 : sans ça, la commande restait marquée "expédiée" côté Shopify même
 * après avoir annulé l'envoi Sendcloud, un vrai risque pour la commande "annulée par erreur" que ce
 * bouton est censé couvrir). Best-effort sur le fulfillment : l'annulation Sendcloud (le plus
 * important — évite une 2ᵉ facturation si on recrée juste après) ne doit jamais échouer à cause
 * d'un souci côté Shopify.
 */
export async function annulerEtiquette(id: string, fulfillmentShopifyId?: string | null): Promise<void> {
  await annulerEnvoi(id);
  if (fulfillmentShopifyId) {
    try {
      await annulerFulfillmentShopify(fulfillmentShopifyId);
    } catch (e) {
      console.warn(`Annulation du fulfillment Shopify ${fulfillmentShopifyId} échouée :`, e instanceof Error ? e.message : e);
    }
  }
}

/** Vérifie si un envoi Sendcloud existe déjà pour cette commande Shopify (même garde-fou anti
 * double-création que pour Boxtal, cf. incident #26586). Appelée à chaque ouverture du panneau
 * d'expédition, avant même d'afficher le formulaire de création. */
export async function verifierExpeditionExistante(commandeShopifyId: number): Promise<ExpeditionSendcloud | null> {
  return chargerExpeditionSendcloudPourCommande(commandeShopifyId);
}

/** Codes de statut Sendcloud considérés comme un échec définitif — jamais d'étiquette à venir,
 * pas la peine de dire "pas encore prête, réessaie dans une minute" (cf. incident du 2026-09-14,
 * commande #27714 : ANNOUNCEMENT_FAILED reste ANNOUNCEMENT_FAILED indéfiniment, l'annonce au
 * transporteur a été rejetée une fois pour toutes, ce n'est pas une histoire de délai). */
const STATUTS_ECHEC_SENDCLOUD = ['ANNOUNCEMENT_FAILED', 'ERROR', 'CANCELLED'];

function estStatutEchecSendcloud(statutCode: string): boolean {
  return STATUTS_ECHEC_SENDCLOUD.includes(statutCode);
}

/** Étiquette d'un envoi Sendcloud déjà créé (cf. verifierExpeditionExistante ci-dessus) — lecture
 * seule, aucun coût, contrairement à creerEtiquette. Renvoie aussi le statut/l'éventuelle raison
 * d'échec : un envoi ANNOUNCEMENT_FAILED n'a jamais eu et n'aura jamais d'étiquette, à distinguer
 * d'un envoi simplement pas encore prêt côté transporteur (cf. STATUTS_ECHEC_SENDCLOUD). */
export async function chargerEtiquetteExistante(
  sendcloudShipmentId: string,
): Promise<{ etiquetteUrl: string | null; statutCode: string; echec: boolean; raisonEchec: string | null }> {
  const envoi = await recupererEnvoi(sendcloudShipmentId);
  const echec = estStatutEchecSendcloud(envoi.statutCode);
  return {
    etiquetteUrl: echec ? null : `/api/etiquette-sendcloud/${envoi.parcelId}`,
    statutCode: envoi.statutCode,
    echec,
    raisonEchec: echec ? await raisonEchecSendcloud(sendcloudShipmentId) : null,
  };
}

/** Message d'erreur détaillé d'un envoi en échec (ex. "le poids volumétrique du colis comporte
 * plus de 3 décimales") — cf. incident du 2026-09-14, pour afficher la vraie cause plutôt qu'un
 * simple "échec" sans explication. Best-effort : jamais bloquant si Sendcloud ne renvoie rien
 * d'exploitable ici. */
async function raisonEchecSendcloud(sendcloudShipmentId: string): Promise<string | null> {
  try {
    return await recupererRaisonEchecEnvoi(sendcloudShipmentId);
  } catch {
    return null;
  }
}

/** Interroge Sendcloud pour de vrai (cf. lib/expeditions-sendcloud.ts) — à n'appeler que depuis un
 * clic explicite ("Vérifier les livraisons"), jamais automatiquement. Ne touche pas à Shopify. */
export async function rafraichirSuivisLivraison(): Promise<[number, ExpeditionSendcloud][]> {
  return [...(await rafraichirStatutsExpeditionsSendcloud())];
}

// ---- La Poste (Lettre Suivie, produits "léger") — retour utilisateur du 2026-09-02, compte de
// RECETTE (étiquettes fictives) tant que le passage en production n'a pas été demandé. ----

export async function verifierExpeditionLaPosteExistante(commandeShopifyId: number): Promise<ExpeditionLaPoste | null> {
  return chargerExpeditionLaPostePourCommande(commandeShopifyId);
}

/** Historique complet (créées + annulées) — retour utilisateur du 2026-09-18 : voir chaque
 * étiquette créée pour cette commande (numéro de suivi + date), pas seulement la plus récente. */
export async function chargerHistoriqueEtiquettesLaPoste(commandeShopifyId: number): Promise<ExpeditionLaPoste[]> {
  return chargerHistoriqueExpeditionLaPoste(commandeShopifyId);
}

/** Génère une étiquette La Poste (recette) puis pousse le tracking sur Shopify — cf. retour
 * utilisateur du 2026-09-16 : "si on envoie pas à Shopify pour x raison de bug ça annule
 * l'étiquette" — contrairement à l'ancien comportement (fulfillment Shopify en best-effort, avec un
 * simple avertissement en cas d'échec), un échec de synchro Shopify annule maintenant l'étiquette
 * La Poste (remboursée) et fait échouer toute la création : jamais d'étiquette payée qui traîne
 * sans être reflétée sur Shopify. */
export async function creerEtiquetteLaPoste(params: {
  produit: ProduitLettre;
  poidsGrammes: number;
  expediteur: AdresseLaPoste;
  destinataire: AdresseLaPoste;
  commandeShopifyId: number;
  commandeNom: string;
  /** Lignes de la commande — plus utilisées ici depuis le retrait de la déduction du stock (2026-12-02). */
  lignes: Pick<LigneCommande, 'sku' | 'quantite'>[];
}): Promise<ExpeditionLaPoste> {
  const etiquette = await creerEtiquetteLettre({
    produit: params.produit,
    poidsGrammes: params.poidsGrammes,
    expediteur: params.expediteur,
    destinataire: params.destinataire,
    reference: params.commandeNom,
  });

  // Enregistré chez nous AVANT tout appel à Shopify — cf. incident du 2026-09-16 : l'étiquette est
  // déjà facturée à ce stade (impossible à annuler gratuitement), donc si CETTE écriture échoue, on
  // veut le savoir tout de suite (throw, pas de try/catch) plutôt que de découvrir après coup que
  // Shopify a été marqué "expédié" (et le client notifié) sans PDF récupérable nulle part — même
  // principe que lib/sendcloud.ts creerEtiquetteEnvoi (ne jamais notifier avant d'être sûr).
  await enregistrerExpeditionLaPoste({
    commandeShopifyId: params.commandeShopifyId,
    commandeNom: params.commandeNom,
    etiquette,
    produit: params.produit,
    fulfillmentShopifyId: null,
  });


  try {
    const fulfillment = await creerFulfillmentShopify({
      commandeShopifyId: params.commandeShopifyId,
      trackingNumber: etiquette.itemId,
      trackingUrl: `https://www.laposte.fr/outils/suivre-vos-envois?code=${etiquette.itemId}`,
      trackingCompany: 'La Poste',
    });
    await marquerExpeditionLaPosteFulfillment(etiquette.itemId, fulfillment.fulfillmentId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Cf. retour utilisateur du 2026-09-18 (incident #27229/#27029) : une commande déjà expédiée
    // (fulfillment order déjà fermé côté Shopify) ne doit plus déclencher l'annulation — c'est le
    // cas légitime d'une étiquette de remplacement (colis perdu, à renvoyer) demandée sur une
    // commande déjà marquée expédiée. On laisse l'étiquette telle quelle (créée, non liée à un
    // fulfillment) plutôt que de l'annuler puis d'échouer, comme c'est arrivé ce jour-là (annulation
    // elle-même en échec juste après création, trop tôt côté La Poste — étiquette restée facturée
    // et bloquante).
    if (message === 'Aucun fulfillment order ouvert pour cette commande') {
      // Demande du 2026-12-16 : le nouveau suivi remplace l'ancien sur Shopify (best-effort,
      // l'étiquette reste valable même si Shopify refuse).
      try {
        await remplacerSuiviDernierFulfillmentShopify({
          commandeShopifyId: params.commandeShopifyId,
          trackingNumber: etiquette.itemId,
          trackingUrl: `https://www.laposte.fr/outils/suivre-vos-envois?code=${etiquette.itemId}`,
          trackingCompany: 'La Poste',
        });
        console.log(`[commandes-shopify] Suivi Shopify remplacé pour ${params.commandeNom} (${etiquette.itemId})`);
      } catch (e2) {
        console.warn(
          `Étiquette La Poste créée pour ${params.commandeNom}, remplacement du suivi Shopify échoué :`,
          e2 instanceof Error ? e2.message : e2,
        );
      }
    } else {
      // Cf. retour utilisateur du 2026-09-16 : plutôt que de laisser une étiquette payée non
      // reflétée sur Shopify (l'ancien comportement, best-effort), on annule tout — remboursée chez
      // La Poste, marquée annulée chez nous, et l'erreur remonte pour que l'écran affiche
      // clairement "échec" (la commande reste "à créer", rien à réimprimer par erreur).
      console.warn(`Fulfillment Shopify échoué pour ${params.commandeNom}, annulation de l'étiquette La Poste :`, message);
      try {
        await annulerEtiquetteLettre(etiquette.itemId);
        await marquerExpeditionLaPosteAnnulee(etiquette.itemId);
      } catch (eAnnulation) {
        console.error(
          `Annulation de l'étiquette La Poste ${etiquette.itemId} (${params.commandeNom}) échouée après échec Shopify — À VÉRIFIER MANUELLEMENT :`,
          eAnnulation instanceof Error ? eAnnulation.message : eAnnulation,
        );
      }
      throw new Error(`Étiquette La Poste créée puis annulée (échec de synchro Shopify) : ${message}`);
    }
  }

  const enregistree = await chargerExpeditionLaPostePourCommande(params.commandeShopifyId);
  if (!enregistree) throw new Error('Étiquette créée mais introuvable juste après enregistrement.');
  return enregistree;
}

export async function annulerEtiquetteLaPoste(itemId: string): Promise<void> {
  await annulerEtiquetteLettre(itemId);
  await marquerExpeditionLaPosteAnnulee(itemId);
}

export interface EtiquetteHistorique {
  cle: string;
  commandeNom: string;
  methode: 'laposte' | 'sendcloud';
  url: string | null;
  creeLe: string;
}

/** Étiquettes (La Poste + Sendcloud) créées depuis `depuisIso`, url ouvrable pour chacune — cf.
 * PanneauHistoriqueEtiquettes, retour utilisateur du 2026-09-05 : "j'ai fait un tout imprimer...
 * j'ai plus accès... il faudrait un moyen de les récupérer" (le PDF fusionné de l'impression en
 * masse n'est jamais stocké, généré à la volée côté navigateur — cf. PanneauImpressionMasse — donc
 * perdu si l'onglet ferme avant d'être enregistré ; les étiquettes d'origine, elles, sont toujours
 * en base). Sendcloud n'a pas de parcelId stocké directement (seulement le shipment id) : une
 * requête par étiquette pour le résoudre, best-effort — une étiquette dont la résolution échoue
 * reste listée avec url:null plutôt que de faire échouer tout le chargement. */
export async function chargerEtiquettesRecentes(depuisIso: string): Promise<EtiquetteHistorique[]> {
  const [laposte, sendcloud] = await Promise.all([
    chargerEtiquettesLaPosteRecentes(depuisIso),
    chargerEtiquettesSendcloudRecentes(depuisIso),
  ]);

  const lignesLaPoste: EtiquetteHistorique[] = laposte.map((l) => ({
    cle: `laposte-${l.id}`,
    commandeNom: l.commandeNom,
    methode: 'laposte',
    url: `/api/etiquette-laposte/${l.id}`,
    creeLe: l.creeLe,
  }));

  const lignesSendcloud: EtiquetteHistorique[] = await Promise.all(
    sendcloud.map(async (l): Promise<EtiquetteHistorique> => {
      try {
        const envoi = await recupererEnvoi(l.sendcloudShipmentId);
        return {
          cle: `sendcloud-${l.id}`,
          commandeNom: l.commandeNom,
          methode: 'sendcloud',
          url: `/api/etiquette-sendcloud/${envoi.parcelId}`,
          creeLe: l.creeLe,
        };
      } catch {
        return { cle: `sendcloud-${l.id}`, commandeNom: l.commandeNom, methode: 'sendcloud', url: null, creeLe: l.creeLe };
      }
    }),
  );

  return [...lignesLaPoste, ...lignesSendcloud].sort((a, b) => (a.creeLe < b.creeLe ? 1 : -1));
}

// ---- Création en masse par lots (retour utilisateur du 2026-12-02 : "lance les 5 par 5" et "quand
// c'est en échec je vois pas le message d'erreur"). ----

export type ElementLotEtiquette =
  | { cle: number; methode: 'laposte'; params: Parameters<typeof creerEtiquetteLaPoste>[0] }
  | { cle: number; methode: 'sendcloud'; params: ParamsCreerEtiquette };

export type ResultatLotEtiquette =
  | {
      cle: number;
      ok: true;
      /** La Poste : PDF en base64 (converti en lien côté navigateur). */
      visualOutputBase64?: string;
      /** Sendcloud : lien vers la route proxy de l'étiquette. */
      etiquetteUrl?: string | null;
      fulfillmentShopifyId: string | null;
    }
  | { cle: number; ok: false; message: string };

/** Crée un lot d'étiquettes EN PARALLÈLE côté serveur. Les server actions appelées depuis le
 * navigateur passent l'une après l'autre (file d'attente Next.js) : sans cette action, lancer 5
 * appels en même temps côté client ne gagnerait rien.
 *
 * Ne lève JAMAIS d'erreur : chaque échec est renvoyé avec son message. En production, Next.js
 * remplace le message d'une erreur levée dans une server action par un texte générique — c'est
 * pour ça que la raison des échecs n'apparaissait pas dans le panneau. */
export async function creerEtiquettesLot(elements: ElementLotEtiquette[]): Promise<ResultatLotEtiquette[]> {
  return Promise.all(
    elements.map(async (el): Promise<ResultatLotEtiquette> => {
      try {
        // Cf. retour utilisateur du 2026-12-02 (117 commandes avec 2 étiquettes ou plus, lots du
        // 28/09 et du 19/10 refaits en entier) : jamais de deuxième étiquette en lot pour une
        // commande qui en a déjà une valide (La Poste non annulée ou Sendcloud non annulée). Pour
        // en refaire une exprès, passer par la commande seule.
        const [dejaLaPoste, dejaSendcloud] = await Promise.all([
          chargerExpeditionLaPostePourCommande(el.params.commandeShopifyId),
          chargerExpeditionSendcloudPourCommande(el.params.commandeShopifyId),
        ]);
        const sendcloudValide = dejaSendcloud && !/cancel/i.test(dejaSendcloud.statutSuivi ?? '') ? dejaSendcloud : null;
        if (dejaLaPoste || sendcloudValide) {
          const quand = dejaLaPoste
            ? `La Poste n° ${dejaLaPoste.laposteItemId} du ${new Date(dejaLaPoste.creeLe).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}`
            : `Sendcloud du ${new Date(sendcloudValide!.majLe).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}`;
          return { cle: el.cle, ok: false, message: `Étiquette déjà créée (${quand}) — pas de doublon` };
        }
        if (el.methode === 'laposte') {
          const expedition = await creerEtiquetteLaPoste(el.params);
          return { cle: el.cle, ok: true, visualOutputBase64: expedition.visualOutputBase64, fulfillmentShopifyId: expedition.fulfillmentShopifyId };
        }
        const r = await creerEtiquette(el.params);
        return { cle: el.cle, ok: true, etiquetteUrl: r.etiquetteUrl, fulfillmentShopifyId: r.fulfillmentShopifyId };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`[impression-masse] Échec pour ${el.params.commandeNom} (${el.methode}) :`, message);
        return { cle: el.cle, ok: false, message: message || 'Erreur inconnue' };
      }
    }),
  );
}
