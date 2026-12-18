// Cache Supabase de l'écran "Commandes Shopify" (cf. migration 0089_hub_commandes_shopify_cache) —
// remplace l'appel Shopify complet (200 commandes) qui se refaisait à chaque visite, sans cache
// (gros contributeur de latence, audit du 2026-09-02). À chaque visite on ne redemande à Shopify que
// ce qui a changé depuis la dernière synchro, avec une minute de marge de sécurité pour ne rien
// manquer ("reviens à 14h59 pour être sûr de pas en louper").
//
// Purge : à l'origine une commande livrée sortait du cache immédiatement ("une fois que c'est livré
// tu la sors du cache, pas besoin de garder en mémoire") — revu suite au retour utilisateur du
// 2026-09-05 ("il faut pas supprimer le cache dès que c'est livré, il nous faut un suivi, à la
// limite on supprime le cache tous les 3 mois") : une commande livrée reste maintenant visible/
// réimprimable, seule l'ancienneté (AGE_MAX_CACHE_MS, cf. plus bas) fait sortir une commande du
// cache.
import { after } from 'next/server';

import {
  listerCommandesMiseAJourDepuis,
  listerCommandesRecentes,
  type CommandeShopify,
  type CommandeShopifyAvecMaj,
  type StatutExpeditionCommande,
} from './shopify';
import type { ExpeditionSendcloud } from './expeditions-sendcloud';
import { chargerExpeditionsLaPoste } from './expeditions-laposte';
import { chargerStatutsSuivi } from './laposte';
import { creerClientSupabaseServeur } from './supabase/server';
import { paginerToutesLesLignes } from './supabase/pagination';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const MARGE_SECURITE_MS = 60_000;
/** Attente maximale de la synchro Shopify avant d'afficher l'écran (cf. commandesShopifyEnCache). */
const DELAI_SYNCHRO_MS = 8_000;
/** Cf. retour utilisateur du 2026-09-05 (révisé le jour même : 3 mois -> 6 mois pour garder plus de
 * marge de suivi/réimpression) — âge (depuis la création Shopify de la commande) au-delà duquel une
 * commande sort du cache, quel que soit son statut de livraison. */
const AGE_MAX_CACHE_MS = 182 * 24 * 60 * 60 * 1000;

/** Commandes déjà traitées affichées tout de suite à l'ouverture de l'écran (cf. plus bas). */
export const JOURS_IMMEDIATS = 14;

export function limiteHistorique(): string {
  return new Date(Date.now() - JOURS_IMMEDIATS * 24 * 3600 * 1000).toISOString();
}

/** Le reste du cache (commandes déjà traitées, plus anciennes que la limite), chargé après
 * l'ouverture de l'écran pour la recherche et les onglets Expédiées / Livrées / etc. */
export async function commandesShopifyHistorique(limiteHistoriqueIso: string): Promise<CommandeShopify[]> {
  const supabase = await creerClientSupabaseServeur();
  const lignes = await paginerToutesLesLignes<LigneBrute>((debut, fin) =>
    supabase
      .from('hub_commandes_shopify_cache')
      .select('*')
      .not('statut_expedition', 'in', '(a_creer,partielle)')
      .lt('cree_le', limiteHistoriqueIso)
      .order('cree_le', { ascending: false })
      .range(debut, fin),
  );
  return lignes.map(versCommandeShopify);
}

interface LigneBrute {
  shopify_id: number;
  nom: string;
  cree_le: string;
  client: string;
  email: string | null;
  statut_paiement: string | null;
  statut_expedition: string;
  statut_expedition_brut: string | null;
  total_prix: string;
  devise: string;
  adresse: string | null;
  adresse_livraison: CommandeShopify['adresseLivraison'];
  moyen_expedition: string | null;
  lignes: CommandeShopify['lignes'];
  fulfillments: CommandeShopify['fulfillments'];
}

function versCommandeShopify(l: LigneBrute): CommandeShopify {
  return {
    id: l.shopify_id,
    nom: l.nom,
    creeLe: l.cree_le,
    client: l.client,
    email: l.email,
    statutPaiement: l.statut_paiement,
    statutExpedition: l.statut_expedition as StatutExpeditionCommande,
    statutExpeditionBrut: l.statut_expedition_brut,
    totalPrix: l.total_prix,
    devise: l.devise,
    adresse: l.adresse,
    adresseLivraison: l.adresse_livraison,
    moyenExpedition: l.moyen_expedition,
    lignes: l.lignes,
    fulfillments: l.fulfillments,
  };
}

function versLigneBrute(c: CommandeShopifyAvecMaj) {
  return {
    shopify_id: c.id,
    nom: c.nom,
    cree_le: c.creeLe,
    client: c.client,
    email: c.email,
    statut_paiement: c.statutPaiement,
    statut_expedition: c.statutExpedition,
    statut_expedition_brut: c.statutExpeditionBrut,
    total_prix: c.totalPrix,
    devise: c.devise,
    adresse: c.adresse,
    adresse_livraison: c.adresseLivraison,
    moyen_expedition: c.moyenExpedition,
    lignes: c.lignes,
    fulfillments: c.fulfillments,
    shopify_updated_at: c.shopifyUpdatedAt,
    synced_at: new Date().toISOString(),
  };
}

/** Synchro Shopify -> cache (mise à jour livrées + upsert incrémental + purge par ancienneté) —
 * extrait de commandesShopifyEnCache pour tourner en arrière-plan via `after()` (cf. plus bas) :
 * cf. retour utilisateur du 2026-09-05 ("ça prend du temps à changer les pages") — mesuré en
 * conditions réelles à 3-17s par visite de l'écran, uniquement parce que la page attendait la fin
 * de cette synchro (rate-limitée à 2 req/s côté Shopify) avant de pouvoir afficher quoi que ce
 * soit, alors que le cache existant est déjà largement à jour la plupart du temps (synchro
 * incrémentale + filet de sécurité nocturne, cf. migration 0094 côté App PIMP IT). */
async function synchroniser(
  supabase: SupabaseClient,
  expeditionsSendcloud: Map<number, ExpeditionSendcloud>,
  etapes: { livrees: boolean; shopify: boolean },
): Promise<void> {
  try {
    const { data: etat } = await supabase.from('hub_commandes_shopify_sync_etat').select('*').single();
    const maintenant = new Date();

    // Cf. retour utilisateur du 2026-09-05 : "il faut pas supprimer le cache dès que c'est livré,
    // il nous faut un suivi, à la limite on supprime le cache tous les 3 mois" — revient sur le
    // choix initial (purge immédiate à la livraison, cf. discussion 2026-08-27) : une commande
    // livrée reste maintenant visible (permet de retrouver/réimprimer une étiquette en cas de
    // souci) et n'est marquée "livrée" que côté statut, jamais supprimée pour ce motif. Seul l'âge
    // (cf. purge en fin de fonction) fait sortir une commande du cache désormais.
    //
    // Sendcloud est la seule source de vérité pour "livrée" sur ces envois (Shopify ne le sait
    // jamais, cf. statutAffiche() côté client).
    if (etapes.livrees) {
      const idsLivresSendcloud = [...expeditionsSendcloud.entries()]
        .filter(([, e]) => e.statutSuivi === 'DELIVERED')
        .map(([id]) => id);
      if (idsLivresSendcloud.length > 0) {
        await supabase.from('hub_commandes_shopify_cache').update({ statut_expedition: 'livree' }).in('shopify_id', idsLivresSendcloud);
      }

      // Même principe pour La Poste (API trackedItemStatus, cf. lib/laposte.ts) : Shopify ne saura
      // jamais qu'une lettre suivie est livrée non plus. Dans son propre try/catch — cette API est
      // en cours de mise en place côté La Poste (URL pas encore fonctionnelle) et ne doit jamais
      // bloquer la mise à jour Sendcloud ci-dessus ni la synchro Shopify qui suit. `isFinal` (pas un
      // code "distribué" précis) est le bon signal : pour une lettre suivie, La Poste ne garantit que
      // l'événement "mis en distribution", jamais forcément une confirmation de livraison explicite.
      try {
        const expeditionsLaPoste = await chargerExpeditionsLaPoste(supabase);
        const itemIds = [...expeditionsLaPoste.values()].map((e) => e.laposteItemId);
        const idsLivresLaPoste: number[] = [];
        for (let i = 0; i < itemIds.length; i += 10) {
          const statuts = await chargerStatutsSuivi(itemIds.slice(i, i + 10));
          for (const s of statuts) {
            if (!s.isFinal) continue;
            const expedition = [...expeditionsLaPoste.values()].find((e) => e.laposteItemId === s.itemId);
            if (expedition) idsLivresLaPoste.push(expedition.commandeShopifyId);
          }
        }
        if (idsLivresLaPoste.length > 0) {
          await supabase.from('hub_commandes_shopify_cache').update({ statut_expedition: 'livree' }).in('shopify_id', idsLivresLaPoste);
        }
      } catch (e) {
        console.warn('Suivi La Poste indisponible, ignoré pour cette synchro :', e instanceof Error ? e.message : e);
      }

    }
    if (!etapes.shopify) return;

    const commandesAJour: CommandeShopifyAvecMaj[] = etat?.derniere_synchro_le
      ? await listerCommandesMiseAJourDepuis(new Date(new Date(etat.derniere_synchro_le).getTime() - MARGE_SECURITE_MS).toISOString())
      : await listerCommandesRecentes(200);

    // Cf. incident 2026-09-05 (#27129, payée le 04/09, jamais entrée dans le cache alors que
    // Shopify la renvoyait bien à la synchro) : la pagination Shopify par updated_at_min peut
    // renvoyer deux fois la même commande si plusieurs commandes partagent exactement le même
    // updated_at à la frontière de deux pages — un upsert Postgres avec un shopify_id en double
    // DANS LE MÊME appel échoue entièrement ("ON CONFLICT DO UPDATE command cannot affect row a
    // second time"), perdant alors TOUTES les commandes du lot, pas seulement le doublon. Dédoublonné
    // ici avant l'upsert (on garde la dernière occurrence, la plus à jour).
    const parId = new Map<number, CommandeShopifyAvecMaj>();
    for (const c of commandesAJour) parId.set(c.id, c);
    const commandesDedupliquees = [...parId.values()];

    // Découpé en lots plutôt qu'un unique upsert : si une commande a un problème de données qui
    // fait échouer l'upsert malgré tout, seul son lot est perdu (retenté à la prochaine synchro,
    // le curseur n'avance pas en cas d'erreur, cf. catch plus bas), pas les 200+ commandes du coup
    // de synchro entier.
    const TAILLE_LOT = 50;
    const lotsEnEchec: string[] = [];
    for (let i = 0; i < commandesDedupliquees.length; i += TAILLE_LOT) {
      const lot = commandesDedupliquees.slice(i, i + TAILLE_LOT);
      const { error } = await supabase.from('hub_commandes_shopify_cache').upsert(lot.map(versLigneBrute));
      if (error) {
        console.warn(`Synchro commandes Shopify : échec du lot ${i / TAILLE_LOT + 1} (${lot.map((c) => c.nom).join(', ')}) —`, error.message);
        lotsEnEchec.push(`lot ${i / TAILLE_LOT + 1} (${lot.length} commande${lot.length > 1 ? 's' : ''}) : ${error.message}`);
      }
    }
    if (lotsEnEchec.length > 0) throw new Error(`Échec partiel de la synchro — ${lotsEnEchec.join(' | ')}`);

    // Purge par ancienneté plutôt que par statut de livraison (cf. commentaire plus haut) — une
    // commande de plus de 3 mois sort du cache quel que soit son statut, gardant la table utilisable
    // sans perdre le suivi/la capacité de réimprimer une étiquette juste après livraison.
    await supabase.from('hub_commandes_shopify_cache').delete().lt('cree_le', new Date(maintenant.getTime() - AGE_MAX_CACHE_MS).toISOString());

    await supabase
      .from('hub_commandes_shopify_sync_etat')
      .update({ derniere_synchro_le: maintenant.toISOString(), ok: true, message: null })
      .eq('id', true);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Erreur inconnue';
    console.warn('Synchro commandes Shopify échouée, on garde le cache tel quel :', message);
    await supabase
      .from('hub_commandes_shopify_sync_etat')
      .update({ ok: false, message })
      .eq('id', true);
  }
}

/** Commandes pas encore livrées, depuis le cache Supabase — répond IMMÉDIATEMENT avec le contenu
 * actuel du cache (déjà à jour la plupart du temps grâce à la synchro incrémentale précédente + au
 * filet de sécurité nocturne, cf. migration 0094) pendant que la synchro Shopify tourne en tâche de
 * fond via `after()` (Next.js) : elle continue après l'envoi de la réponse, sans faire attendre
 * l'écran. Un échec Shopify (rate limit, réseau) ne fait jamais planter l'écran ni la synchro de
 * fond — cf. synchroniser() ci-dessus.
 *
 * `expeditionsSendcloud` : passé par l'appelant (page.tsx) plutôt que rechargé ici — il en a de
 * toute façon besoin pour l'affichage, inutile de faire la même requête Supabase deux fois par
 * visite (audit latence du 2026-09-02). */
export async function commandesShopifyEnCache(
  expeditionsSendcloud: Map<number, ExpeditionSendcloud>,
  limiteHistoriqueIso: string,
): Promise<CommandeShopify[]> {
  const supabase = await creerClientSupabaseServeur();

  // Le client ci-dessus est lié aux cookies de la requête (cf. lib/supabase/server.ts) : Next.js
  // interdit de toucher aux cookies depuis un callback `after()` ("used cookies inside after()"),
  // ce que ce client ferait quand même en interne (rafraîchissement de session) même sans y
  // toucher explicitement. Le callback reçoit donc un client à part, sans cookies, authentifié par
  // le jeton d'accès déjà récupéré ici (avant l'envoi de la réponse).
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (session) {
    const supabaseArrierePlan = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: `Bearer ${session.access_token}` } },
    });
    // Cf. retour utilisateur du 2026-12-02 (#31365 traitée dans Shopify à 9h27, encore « à créer »
    // dans le Hub l'après-midi) : la synchro Shopify tournait entièrement APRÈS l'envoi de la page,
    // donc l'écran montrait toujours l'état de la visite précédente — une commande traitée entre
    // deux visites n'apparaissait à jour qu'à la visite suivante. La partie Shopify (incrémentale,
    // en général un seul appel) est maintenant attendue avant d'afficher, plafonnée à
    // DELAI_SYNCHRO_MS pour ne jamais bloquer l'écran (elle continue alors en fond et sera visible
    // au prochain affichage). Seules les mises à jour « livrée » Sendcloud/La Poste, lentes,
    // restent en arrière-plan.
    await Promise.race([
      synchroniser(supabaseArrierePlan, expeditionsSendcloud, { livrees: false, shopify: true }),
      new Promise((r) => setTimeout(r, DELAI_SYNCHRO_MS)),
    ]);
    after(() => synchroniser(supabaseArrierePlan, expeditionsSendcloud, { livrees: true, shopify: false }));
  }

  // Paginé par blocs de 1000 plutôt qu'un .select('*') seul — PostgREST plafonne sinon
  // silencieusement à sa limite de lignes par défaut (aucune erreur renvoyée). Cf. incident
  // 2026-09-15 : le cache dépassant les 1000 lignes (1177 à ce moment), les commandes les plus
  // ANCIENNES de la fenêtre de 6 mois (triées par cree_le décroissant) disparaissaient purement et
  // simplement de l'écran — recherche y compris — sans le moindre message d'erreur (#17933,
  // vieille de 3 mois, en a fait les frais). Boucle jusqu'à une page incomplète (fin des données).
  // Chargement en deux temps (retour utilisateur du 2026-12-18 : « ça met 10 ans à ouvrir les
  // commandes ») : le cache fait ~14 000 commandes sur 6 mois, tout envoyer d'un coup au navigateur
  // prenait des secondes. Ici seulement les commandes à traiter (pas encore créées / partielles,
  // quel que soit leur âge) et celles des JOURS_IMMEDIATS derniers jours ; le reste arrive ensuite
  // en arrière-plan via commandesShopifyHistorique (même limite, aucune commande en double ni
  // oubliée entre les deux).
  const lignes = await paginerToutesLesLignes<LigneBrute>((debut, fin) =>
    supabase
      .from('hub_commandes_shopify_cache')
      .select('*')
      .or(`statut_expedition.in.(a_creer,partielle),cree_le.gte.${limiteHistoriqueIso}`)
      .order('cree_le', { ascending: false })
      .range(debut, fin),
  );
  const commandes = lignes.map(versCommandeShopify);

  // Cf. retour utilisateur du 2026-12-02 ("il faut surtout pas qu'on voie des étiquettes déjà avec
  // un numéro de suivi dans pas encore créé") : si l'étiquette a été créée mais que le fulfillment
  // Shopify a échoué ou n'est pas encore remonté, la commande restait « à créer » et repartait dans
  // le lot suivant (source des doublons). Toute commande qui a une étiquette valide dans le Hub
  // (La Poste non annulée, Sendcloud non annulée) est affichée comme expédiée.
  const aCreer = commandes.filter((c) => c.statutExpedition === 'a_creer' || c.statutExpedition === 'partielle').map((c) => c.id);
  const avecEtiquette = new Set<number>();
  for (const [id, e] of expeditionsSendcloud) if (!/cancel/i.test(e.statutSuivi ?? '')) avecEtiquette.add(id);
  for (let i = 0; i < aCreer.length; i += 200) {
    const { data } = await supabase
      .from('expeditions_laposte')
      .select('commande_shopify_id')
      .eq('statut', 'cree')
      .in('commande_shopify_id', aCreer.slice(i, i + 200));
    for (const l of (data ?? []) as { commande_shopify_id: number }[]) avecEtiquette.add(l.commande_shopify_id);
  }
  return commandes.map((c) =>
    (c.statutExpedition === 'a_creer' || c.statutExpedition === 'partielle') && avecEtiquette.has(c.id)
      ? { ...c, statutExpedition: 'expediee' as StatutExpeditionCommande }
      : c,
  );
}
