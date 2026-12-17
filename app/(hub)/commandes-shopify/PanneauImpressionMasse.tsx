'use client';

import { useEffect, useMemo, useState } from 'react';

import { PRIX_LETTRE_VERTE_SUIVIE_HT } from '@/lib/laposte';
import type { OptionExpedition } from '@/lib/sendcloud';
import type { ClassificationCommande } from '@/lib/classification-produits';
import type { RegleLivraison } from '@/lib/regles-livraison';
import type { CommandeShopify } from '@/lib/shopify';
import {
  chargerDetailPointRelais,
  chargerPointEtCarrierConnu,
  chargerPointsRelais,
  creerEtiquettesLot,
  verifierCommandesEnSuspens,
  type ElementLotEtiquette,
  type ResultatLotEtiquette,
} from './actions';
import { envoyerCommandesWeb, type CommandeWebAEnvoyer } from './actions-commandes-web';
import {
  adresseLivraisonVersDestinataire,
  base64VersBlobUrl,
  chargerExpediteur,
  destinataireExploitable,
  DIMENSIONS_PAR_DEFAUT,
  type Expediteur,
  fusionnerPdfs,
  POIDS_PAR_DEFAUT_KG,
  prixInconnu,
  resoudreExpedition,
  versAdresseLaPoste,
  versSendcloudAddress,
} from './expedition-commun';
import { estShippedBySeller, verifierTelephone } from '@/lib/verification-telephone';

const POIDS_GRAMMES_DEFAUT = Math.round(POIDS_PAR_DEFAUT_KG * 1000);
/** Nombre d'étiquettes créées en même temps (retour utilisateur du 2026-12-02 : "5 par 5"). */
const TAILLE_LOT = 5;

type StatutLigne = 'attente' | 'en_cours' | 'succes' | 'echec';
type Methode = 'laposte' | 'sendcloud';

interface Ligne {
  commande: CommandeShopify;
  eligible: boolean;
  raisonExclusion?: string;
  methode?: Methode;
  /** Sendcloud uniquement — La Poste n'a pas d'offre à comparer, juste le tarif contractuel fixe. */
  offre?: OptionExpedition;
  /** Point relais déjà connu par Sendcloud pour cette commande (choix réel du client au checkout,
   * cf. retour utilisateur du 2026-09-05 : "le point de retrait il est deja choisi") — permet de
   * créer l'étiquette en masse sans vérification manuelle quand ce n'est pas un point deviné/auto-
   * assigné (cf. lib/sendcloud.ts PointEtCarrierConnu.autoAssigne). */
  pointRelaisId?: number;
  pointRelaisNom?: string;
  poidsGrammes: number;
  /** Téléphone normalisé (+33…) des commandes "Shipped by Seller" Sendcloud — cf.
   * lib/verification-telephone.ts. Absent = téléphone Shopify envoyé tel quel. */
  telephoneNormalise?: string;
  /** Avertissement non bloquant (numéro qui ne ressemble pas à un mobile). */
  avertissementTelephone?: string;
}

/** Libellé du groupe dans le récapitulatif — "Lettre Suivie" pour La Poste, le nom du transporteur
 * Sendcloud sinon (ex. "Mondial Relay") : reflète ce qui a réellement matché la règle de livraison,
 * pas un libellé générique "Sendcloud". */
function libelleGroupe(l: Ligne): string {
  return l.methode === 'laposte' ? 'Lettre Suivie (La Poste)' : (l.offre?.transporteurNom ?? 'Sendcloud');
}

/** Prix estimé d'une ligne éligible — tarif fixe pour La Poste (pas de devis en direct côté API,
 * cf. lib/laposte.ts), prix Sendcloud sinon (peut être inconnu avant création, cf. prixInconnu). */
function prixLigne(l: Ligne): number | null {
  if (l.methode === 'laposte') return PRIX_LETTRE_VERTE_SUIVIE_HT;
  if (!l.offre || prixInconnu(l.offre)) return null;
  return l.offre.prix!.value;
}

interface Resultat {
  statut: StatutLigne;
  message?: string;
  etiquetteUrl?: string | null;
}

function formatPrix(n: number): string {
  return `${n.toFixed(2)} €`;
}

/** Création en masse d'étiquettes (cf. discussion 2026-08-29 : "un bouton imprimer toutes les
 * commandes", migré de Boxtal) — RÉEL et FACTURÉ pour chaque commande éligible, une confirmation
 * unique avec le total estimé avant de lancer. Routage 100% piloté par les règles de livraison (cf.
 * retour utilisateur du 2026-09-05, lib/regles-livraison.ts) : chaque commande doit correspondre
 * EXACTEMENT (mode de livraison Shopify, poids, destination) à une règle qui dit La Poste ou
 * Sendcloud+code — sans correspondance exacte, exclue avec la raison affichée, jamais de tentative
 * "au hasard" ni de repli implicite. */
export function PanneauImpressionMasse({
  commandes,
  regles,
  poidsConnus,
  classification,
  onFermer,
}: {
  commandes: CommandeShopify[];
  regles: RegleLivraison[];
  /** Poids réel (grammes) par commande — cf. lib/poids-commandes.ts. Une commande absente utilise
   * le poids par défaut, à ne jamais laisser créer une étiquette en masse sans avoir vérifié le
   * vrai poids d'abord si le colis contient autre chose que des pins pesés. */
  poidsConnus: Map<number, number>;
  /** 'leger'/'lourd' par commande (cf. lib/classification-produits.ts) — conditionne les règles de
   * livraison réservées aux produits légers. */
  classification: Map<number, ClassificationCommande>;
  onFermer: () => void;
}) {
  const [expediteur, setExpediteur] = useState<Expediteur | null>(null);
  const [etape, setEtape] = useState<'chargement' | 'apercu' | 'confirmation' | 'traitement' | 'termine'>('chargement');
  const [resultats, setResultats] = useState<Map<number, Resultat>>(new Map());
  const [lignes, setLignes] = useState<Ligne[]>([]);
  const [pdfFusionUrl, setPdfFusionUrl] = useState<string | null>(null);
  const [pdfFusionPages, setPdfFusionPages] = useState(0);
  const [pdfFusionEchecs, setPdfFusionEchecs] = useState(0);
  const [fusionEnCours, setFusionEnCours] = useState(false);
  const [fusionErreur, setFusionErreur] = useState<string | null>(null);

  useEffect(() => {
    setExpediteur(chargerExpediteur());
  }, []);

  useEffect(() => {
    if (!expediteur) return;
    let annule = false;
    setEtape('chargement');
    const aVerifier = commandes.filter((cmd) => cmd.statutExpedition === 'a_creer' || cmd.statutExpedition === 'partielle');

    (async () => {
      // Cf. retour utilisateur du 2026-09-05 : des commandes "Shipped by Seller" arrivent parfois
      // suspendues côté Shopify (ON_HOLD) — invisible depuis le statut REST utilisé pour la liste
      // (fulfillment_status vaut null aussi bien pour "pas encore créée" que "suspendue"), donc
      // vérifié à part ici avant de proposer quoi que ce soit en création. Jamais tentée en masse
      // tant que ce n'est pas confirmé, quel que soit le nombre de commandes candidates.
      const enSuspens = await verifierCommandesEnSuspens(aVerifier.map((c) => c.id))
        .then((ids) => new Set(ids))
        .catch(() => new Set<number>());

      const r = await Promise.all(
        aVerifier.map(async (commande): Promise<Ligne> => {
          const poidsGrammes = poidsConnus.get(commande.id) ?? POIDS_GRAMMES_DEFAUT;
          const estLeger = classification.get(commande.id) === 'leger';
          const destinataire = adresseLivraisonVersDestinataire(commande.adresseLivraison, commande.email);

          if (enSuspens.has(commande.id)) {
            return {
              commande,
              eligible: false,
              raisonExclusion: "commande suspendue sur Shopify — ne pas expédier tant que le blocage n'est pas levé",
              poidsGrammes,
            };
          }

          if (!destinataireExploitable(destinataire)) return { commande, eligible: false, raisonExclusion: 'adresse destinataire incomplète', poidsGrammes };

          // Cf. retour utilisateur du 2026-09-05 : matching EXACT (mode de livraison, poids,
          // destination) uniquement, plus aucun repli implicite — cf. expedition-commun.ts
          // resoudreExpedition. Sans règle exacte pour cette combinaison, la commande est exclue,
          // point final : ni "léger + France → La Poste par défaut", ni "moins cher tous
          // transporteurs confondus".
          const resultat = await resoudreExpedition(commande, regles, poidsGrammes, estLeger, expediteur);
          if (!resultat) {
            return { commande, eligible: false, raisonExclusion: 'aucune règle ne correspond exactement (mode de livraison, poids, destination)', poidsGrammes };
          }
          if (resultat.transporteur === 'laposte') {
            return { commande, eligible: true, methode: 'laposte', poidsGrammes };
          }

          const offre = resultat.offre;

          // Cf. retour utilisateur du 2026-12-10 : TikTok "Shipped by Seller" hors La Poste —
          // téléphone vérifié (code du locker par SMS, e-mail TikTok masqué). Invalide = exclue,
          // à corriger dans le panneau d'expédition de la commande.
          let tel: Pick<Ligne, 'telephoneNormalise' | 'avertissementTelephone'> = {};
          if (estShippedBySeller(commande.moyenExpedition)) {
            const v = verifierTelephone(destinataire.telephone, destinataire.paysCode);
            if (!v.ok) {
              return { commande, eligible: false, raisonExclusion: `téléphone — ${v.erreur}`, poidsGrammes };
            }
            tel = { telephoneNormalise: v.normalise ?? undefined, avertissementTelephone: v.avertissement };
          }

          // Point relais : Sendcloud connaît déjà le point choisi par le client à son propre
          // sélecteur post-achat (cf. lib/sendcloud.ts recupererPointEtCarrierCommande, retour
          // utilisateur du 2026-09-05 : "le point de retrait il est deja choisi") — on ne le
          // redemande/devine jamais, mais s'il est confirmé (pas juste auto-assigné par Sendcloud
          // faute de choix réel, cf. PointEtCarrierConnu.autoAssigne) on peut créer directement avec
          // ce point ici plutôt que forcer une vérification manuelle commande par commande.
          if (offre.pointRelaisRequis) {
            const connu = await chargerPointEtCarrierConnu(commande.nom).catch(() => null);
            if (connu?.pointRelaisId && !connu.autoAssigne) {
              const pointRelaisNom = await chargerDetailPointRelais(connu.pointRelaisId)
                .then((p) => p.nom)
                .catch(() => undefined);
              return { commande, eligible: true, methode: 'sendcloud', offre, pointRelaisId: connu.pointRelaisId, pointRelaisNom, poidsGrammes, ...tel };
            }
            // Pas de point confirmé par le client (ou juste auto-assigné par Sendcloud faute de
            // choix réel, cf. autoAssigne) — cf. retour utilisateur du 2026-09-07 : "des fois le
            // point relais n'est pas sélectionné [...] sélectionner automatiquement le point
            // relais le plus proche de son adresse" : recherche et prend le plus proche plutôt que
            // d'exclure la commande pour vérification manuelle.
            const points = await chargerPointsRelais(
              { street: destinataire.adresse1, city: destinataire.ville, postalCode: destinataire.codePostal, countryIsoCode: destinataire.paysCode.toUpperCase() },
              offre.transporteurCode,
            ).catch(() => []);
            const plusProche = [...points].sort((a, b) => (a.distanceMetres ?? Infinity) - (b.distanceMetres ?? Infinity))[0];
            if (!plusProche) {
              return { commande, eligible: false, raisonExclusion: 'point relais — aucun point trouvé pour cette adresse', poidsGrammes };
            }
            return {
              commande,
              eligible: true,
              methode: 'sendcloud',
              offre,
              pointRelaisId: plusProche.id,
              pointRelaisNom: `${plusProche.nom} (plus proche, auto)`,
              ...tel,
              poidsGrammes,
            };
          }
          return { commande, eligible: true, methode: 'sendcloud', offre, poidsGrammes, ...tel };
        }),
      );

      if (annule) return;
      setLignes(r);
      setEtape('apercu');
    })();

    return () => {
      annule = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expediteur, commandes, regles, poidsConnus, classification]);

  const eligibles = lignes.filter((l) => l.eligible);
  const exclues = lignes.filter((l) => !l.eligible);
  const totalEstime = eligibles.reduce((s, l) => s + (prixLigne(l) ?? 0), 0);
  const eligiblesSansPrix = eligibles.filter((l) => prixLigne(l) === null);

  // Récapitulatif par méthode (retour utilisateur du 2026-09-04 : "X lettre suivi X mondial
  // relay avec le prix estimé à côté") — groupé par transporteur réel, pas juste
  // La Poste/Sendcloud : deux règles de livraison Sendcloud différentes peuvent matcher des
  // transporteurs différents, chacun mérite sa propre ligne plutôt qu'un total "Sendcloud" flou.
  const recapParGroupe = useMemo(() => {
    const parGroupe = new Map<string, { lignes: Ligne[]; total: number; sansPrix: number }>();
    for (const l of eligibles) {
      const cle = libelleGroupe(l);
      const groupe = parGroupe.get(cle) ?? { lignes: [], total: 0, sansPrix: 0 };
      groupe.lignes.push(l);
      const prix = prixLigne(l);
      if (prix === null) groupe.sansPrix += 1;
      else groupe.total += prix;
      parGroupe.set(cle, groupe);
    }
    return [...parGroupe.entries()].sort(([, a], [, b]) => b.lignes.length - a.lignes.length);
  }, [eligibles]);

  const expediteurPret = expediteur && destinataireExploitable(expediteur);

  const versElementLot = (ligne: Ligne, exp: Expediteur): ElementLotEtiquette => {
    const destinataire = adresseLivraisonVersDestinataire(ligne.commande.adresseLivraison, ligne.commande.email);
    if (ligne.methode === 'laposte') {
      return {
        cle: ligne.commande.id,
        methode: 'laposte',
        params: {
          produit: 'K7',
          poidsGrammes: ligne.poidsGrammes,
          expediteur: versAdresseLaPoste(exp),
          destinataire: versAdresseLaPoste(destinataire),
          commandeShopifyId: ligne.commande.id,
          commandeNom: ligne.commande.nom,
          lignes: ligne.commande.lignes,
        },
      };
    }
    return {
      cle: ligne.commande.id,
      methode: 'sendcloud',
      params: {
        shippingOptionCode: ligne.offre!.code,
        fromAddress: versSendcloudAddress(exp),
        toAddress: versSendcloudAddress(
          ligne.telephoneNormalise ? { ...destinataire, telephone: ligne.telephoneNormalise } : destinataire,
        ),
        poidsKg: ligne.poidsGrammes / 1000,
        dimensionsCm: DIMENSIONS_PAR_DEFAUT,
        totalCommande: { value: Number(ligne.commande.totalPrix) || 1, devise: ligne.commande.devise },
        commandeShopifyId: ligne.commande.id,
        commandeNom: ligne.commande.nom,
        pointRelaisId: ligne.pointRelaisId,
        lignes: ligne.commande.lignes,
      },
    };
  };

  // Cf. retour utilisateur du 2026-12-02 : "lance les 5 par 5" — chaque lot de TAILLE_LOT commandes
  // part en un seul appel serveur qui les crée en parallèle (cf. actions.ts creerEtiquettesLot), le
  // lot suivant attend la fin du précédent. Les échecs reviennent avec leur vrai message.
  const lancer = async () => {
    if (!expediteur) return;
    setEnvoiApp('aucun');
    setEtape('traitement');
    for (let i = 0; i < eligibles.length; i += TAILLE_LOT) {
      const lot = eligibles.slice(i, i + TAILLE_LOT);
      setResultats((prev) => {
        const m = new Map(prev);
        for (const l of lot) m.set(l.commande.id, { statut: 'en_cours' });
        return m;
      });
      let reponses: ResultatLotEtiquette[];
      try {
        reponses = await creerEtiquettesLot(lot.map((l) => versElementLot(l, expediteur)));
      } catch (e) {
        // Appel serveur lui-même en échec (coupure réseau, délai dépassé…) : on ne sait pas si les
        // étiquettes de ce lot ont été créées — à vérifier avant de relancer.
        const message = `Pas de réponse du serveur pour ce lot (${e instanceof Error ? e.message : 'erreur inconnue'}) — vérifie sur Shopify si l'étiquette a été créée avant de relancer`;
        reponses = lot.map((l) => ({ cle: l.commande.id, ok: false as const, message }));
      }
      setResultats((prev) => {
        const m = new Map(prev);
        for (const r of reponses) {
          if (!r.ok) {
            m.set(r.cle, { statut: 'echec', message: r.message });
            continue;
          }
          const etiquetteUrl = r.visualOutputBase64 ? base64VersBlobUrl(r.visualOutputBase64, 'application/pdf') : (r.etiquetteUrl ?? null);
          // Cf. retour utilisateur du 2026-09-05 (commande #27024) — l'étiquette peut réussir
          // (facturée) alors que la synchro Shopify échoue : sans ce message la commande reste "à
          // créer" sans explication, avec le risque de la recréer par erreur.
          const message =
            r.fulfillmentShopifyId === null
              ? "créée et facturée mais synchro Shopify échouée — la commande va rester \"à créer\", ne pas recréer"
              : undefined;
          m.set(r.cle, { statut: 'succes', etiquetteUrl, message });
        }
        return m;
      });
    }
    setEtape('termine');
  };

  // Cf. retour utilisateur du 2026-09-05 : "quand jappuie sur tout ouvrir imprimer ca fait un pdf
  // quavec une etiquette et pas les 20" — appeler window.open() en boucle (une fois par étiquette)
  // se heurte au bloqueur de popups du navigateur, qui n'autorise qu'un seul window.open() par
  // clic ; tous les suivants sont silencieusement bloqués, d'où l'impression qu'une seule étiquette
  // a été ouverte. Remplacé par une fusion de toutes les étiquettes réussies en UN SEUL PDF
  // (pdf-lib, même lib que pour le recadrage Chronopost) ouvert via un unique lien <a> — jamais
  // bloqué, contrairement à window.open().
  useEffect(() => {
    if (etape !== 'termine') {
      setPdfFusionUrl(null);
      setPdfFusionPages(0);
      setPdfFusionEchecs(0);
      setFusionErreur(null);
      return;
    }
    const urls = [...resultats.values()].filter((r) => r.statut === 'succes' && r.etiquetteUrl).map((r) => r.etiquetteUrl!);
    if (urls.length === 0) return;
    let annule = false;
    setFusionEnCours(true);
    setFusionErreur(null);
    fusionnerPdfs(urls)
      .then((resultat) => {
        if (annule) return;
        if (!resultat.url) {
          setFusionErreur('Aucune étiquette récupérable — ouvre-les une par une ci-dessus.');
          return;
        }
        setPdfFusionUrl(resultat.url);
        setPdfFusionPages(resultat.pagesFusionnees);
        setPdfFusionEchecs(resultat.echecs);
      })
      .catch((e) => {
        if (!annule) setFusionErreur(e instanceof Error ? e.message : 'Échec de la fusion des étiquettes.');
      })
      .finally(() => {
        if (!annule) setFusionEnCours(false);
      });
    return () => {
      annule = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etape]);

  // Cf. retour utilisateur du 2026-11-18 : les commandes imprimées partent dans l'appli Pimp It
  // (Stock > Local > Commandes web) au clic sur "Ouvrir" — dans l'ordre du PDF, puis celles que le
  // Hub n'a pas pu créer (à faire sur Sendcloud) en dernier. En arrière-plan : n'attend jamais la
  // réponse pour ouvrir le PDF.
  const [envoiApp, setEnvoiApp] = useState<'aucun' | 'en_cours' | 'ok' | 'echec'>('aucun');
  const versCommandeWeb = (l: Ligne, source: CommandeWebAEnvoyer['source']): CommandeWebAEnvoyer => ({
    shopifyOrderId: l.commande.id,
    nom: l.commande.nom,
    client: l.commande.client,
    moyenExpedition: l.commande.moyenExpedition,
    source,
    transporteur: source === 'sendcloud_manuel' ? 'À faire sur Sendcloud' : libelleGroupe(l),
    lignes: l.commande.lignes,
  });
  const envoyerVersApp = (lignesAEnvoyer: CommandeWebAEnvoyer[]) => {
    if (lignesAEnvoyer.length === 0) return;
    setEnvoiApp('en_cours');
    envoyerCommandesWeb(lignesAEnvoyer)
      .then(() => setEnvoiApp('ok'))
      .catch(() => setEnvoiApp('echec'));
  };
  const envoyerLotVersApp = () => {
    const imprimees = eligibles
      .filter((l) => resultats.get(l.commande.id)?.statut === 'succes')
      .map((l) => versCommandeWeb(l, l.methode === 'laposte' ? 'laposte' : 'sendcloud'));
    // Les commandes en échec pendant le lot (ex. Mondial Relay « house_number » vide, 31851 du
    // 2026-12-04) sont faites à la main sur Sendcloud : elles partent aussi dans la file de l'appli.
    const enEchec = eligibles
      .filter((l) => resultats.get(l.commande.id)?.statut === 'echec')
      .map((l) => versCommandeWeb(l, 'sendcloud_manuel'));
    const aFaireSurSendcloud = [
      ...exclues.filter((l) => !l.raisonExclusion?.includes('suspendue')).map((l) => versCommandeWeb(l, 'sendcloud_manuel')),
      ...enEchec,
    ];
    envoyerVersApp([...imprimees, ...aFaireSurSendcloud]);
  };

  // Retour utilisateur du 2026-12-16 : 77 commandes imprimées le matin n'étaient jamais arrivées
  // dans l'appli, car l'envoi n'avait lieu qu'au clic sur « Ouvrir le PDF » (bouton absent si la
  // fusion échoue, ou PDF ouvert autrement). Désormais l'envoi part tout seul dès la fin du lot ;
  // le bouton ne renvoie plus que si l'envoi a échoué (l'envoi ne duplique jamais une commande).
  useEffect(() => {
    if (etape === 'termine' && envoiApp === 'aucun') envoyerLotVersApp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etape]);

  const nbSucces = [...resultats.values()].filter((r) => r.statut === 'succes').length;
  // Bouton « Pin's perso » à côté de « Ouvrir le PDF » (demande du 2026-12-17) : les commandes du
  // lot qui ont une photo de pin's perso, ouvertes dans la page Pin's perso (tout coché).
  const commandesAvecPinsPerso = lignes
    .filter((l) => resultats.get(l.commande.id)?.statut === 'succes')
    .filter((l) => l.commande.lignes.some((li) => (li.proprietes ?? []).some((p) => /^https?:\/\/\S+\.(png|jpe?g|webp|gif|heic)(\?\S*)?$/i.test(p.valeur.trim()))))
    .map((l) => l.commande.nom);
  const nbEchecs = [...resultats.values()].filter((r) => r.statut === 'echec').length;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4" onClick={etape === 'apercu' ? onFermer : undefined}>
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">Créer et imprimer les étiquettes</h2>
          {etape !== 'traitement' && (
            <button type="button" onClick={onFermer} className="text-slate-400 hover:text-slate-700">
              ✕
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {!expediteur ? (
            <p className="text-sm text-slate-400">Chargement…</p>
          ) : !expediteurPret ? (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              Renseigne d&apos;abord ton adresse expéditeur : ouvre n&apos;importe quelle commande pas encore
              expédiée, remplis la section &quot;Expéditeur&quot; du panneau, puis reviens ici.
            </p>
          ) : etape === 'chargement' ? (
            <p className="text-sm text-slate-400">Calcul des offres pour chaque commande…</p>
          ) : (
            <>
              <p className="mb-3 text-xs font-semibold text-amber-700">
                Compte de production — chaque commande ci-dessous sera réellement expédiée et facturée (La Poste
                pour les produits légers, Sendcloud sinon). Poids calculé depuis les articles pesés en stock quand
                c&apos;est possible, sinon poids par défaut ({POIDS_PAR_DEFAUT_KG} kg) — vérifie les commandes
                marquées &quot;poids par défaut&quot; ci-dessous avant de lancer. Dimensions Sendcloud toujours par
                défaut ({DIMENSIONS_PAR_DEFAUT.longueur}×{DIMENSIONS_PAR_DEFAUT.largeur}×{DIMENSIONS_PAR_DEFAUT.hauteur} cm).
                Pour les commandes lourdes, seules celles dont le mode de livraison correspond à une règle de
                livraison sont proposées ici, et les points relais sont exclus (vérification du point requise) —
                crée-les une par une depuis la commande.
              </p>

              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {eligibles.length} commande{eligibles.length > 1 ? 's' : ''} prête{eligibles.length > 1 ? 's' : ''} — total
                estimé {formatPrix(totalEstime)}
                {eligiblesSansPrix.length > 0 &&
                  ` (+ ${eligiblesSansPrix.length} commande${eligiblesSansPrix.length > 1 ? 's' : ''} à prix inconnu avant création)`}
              </p>

              {/* Récapitulatif par transporteur (retour utilisateur du 2026-09-04) — ex. "12 Lettre
                  Suivie (La Poste) — 21,60 €" / "5 Mondial Relay — 34,50 €". */}
              {recapParGroupe.length > 0 && (
                <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  {recapParGroupe.map(([libelle, g]) => (
                    <div key={libelle} className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">
                        {g.lignes.length} {libelle}
                      </span>
                      <span className="font-semibold text-slate-700">
                        {formatPrix(g.total)}
                        {g.sansPrix > 0 && ` (+ ${g.sansPrix} prix inconnu)`}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mb-3 max-h-56 overflow-y-auto rounded-lg border border-slate-200">
                {eligibles.map((l) => {
                  const r = resultats.get(l.commande.id);
                  const prix = prixLigne(l);
                  return (
                    <div key={l.commande.id} className="border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-700">
                        {l.commande.nom} — {l.commande.client}
                        <span className="ml-1.5 text-xs text-slate-400">
                          (⚙ {libelleGroupe(l)}
                          {l.offre ? ` — ${l.offre.nom}` : ''}
                          {l.pointRelaisNom ? ` → ${l.pointRelaisNom}` : ''}, {(l.poidsGrammes / 1000).toFixed(3)} kg
                          {!poidsConnus.has(l.commande.id) && (
                            <span className="text-amber-600" title="Poids par défaut — au moins un article sans poids pesé en stock">
                              {' '}
                              (défaut)
                            </span>
                          )}
                          )
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="font-semibold text-slate-600">{prix === null ? 'prix après création' : formatPrix(prix)}</span>
                        {r?.statut === 'en_cours' && <span className="text-xs text-slate-400">…</span>}
                        {r?.statut === 'succes' && (
                          <>
                            {r.etiquetteUrl ? (
                              <a
                                href={r.etiquetteUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={() => envoyerVersApp([versCommandeWeb(l, l.methode === 'laposte' ? 'laposte' : 'sendcloud')])}
                                className="text-xs font-semibold text-emerald-600 hover:underline"
                              >
                                Ouvrir
                              </a>
                            ) : (
                              <span className="text-xs font-semibold text-emerald-600">Créée</span>
                            )}
                            {r.message && (
                              <span className="text-xs font-semibold text-amber-600" title={r.message}>
                                ⚠
                              </span>
                            )}
                          </>
                        )}
                        {r?.statut === 'echec' && <span className="text-xs font-semibold text-red-600">Échec</span>}
                      </span>
                    </div>
                    {/* Cf. retour utilisateur du 2026-12-02 : "quand c'est en échec je vois pas le
                        message d'erreur" — affiché en clair sous la ligne, plus seulement en infobulle. */}
                    {r?.message && (
                      <p
                        className={`mt-1 break-words rounded px-2 py-1 text-xs ${
                          r.statut === 'echec' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {r.statut === 'echec' ? 'Raison : ' : '⚠ '}
                        {r.message}
                      </p>
                    )}
                    </div>
                  );
                })}
                {eligibles.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">Aucune commande éligible.</p>}
              </div>

              {eligibles.some((l) => l.avertissementTelephone) && (
                <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <p className="mb-1 font-semibold">Téléphone à vérifier (créées quand même) :</p>
                  {eligibles
                    .filter((l) => l.avertissementTelephone)
                    .map((l) => (
                      <p key={l.commande.id}>
                        {l.commande.nom} — {l.commande.client} : {l.avertissementTelephone}
                      </p>
                    ))}
                </div>
              )}

              {exclues.length > 0 && (
                <details className="mb-3">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-400">
                    {exclues.length} commande{exclues.length > 1 ? 's' : ''} ignorée{exclues.length > 1 ? 's' : ''}
                  </summary>
                  <div className="mt-1.5 max-h-32 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50">
                    {exclues.map((l) => (
                      <div key={l.commande.id} className="flex items-center justify-between px-3 py-1.5 text-xs">
                        <span className="text-slate-600">
                          {l.commande.nom} — {l.commande.client}
                        </span>
                        <span className="text-red-500">{l.raisonExclusion}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {etape === 'termine' && (
                <div className="mb-3 flex items-center justify-between rounded-lg bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-700">
                    {nbSucces} créée{nbSucces > 1 ? 's' : ''}
                    {nbEchecs > 0 && `, ${nbEchecs} échec${nbEchecs > 1 ? 's' : ''}`}
                    {envoiApp !== 'aucun' && (
                      <span
                        className={`ml-2 text-xs font-semibold ${
                          envoiApp === 'echec' ? 'text-red-600' : envoiApp === 'ok' ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      >
                        {envoiApp === 'en_cours' ? "· Envoi à l'appli…" : envoiApp === 'ok' ? "· ✓ Envoyées à l'appli" : ''}
                      </span>
                    )}
                    {envoiApp === 'echec' && (
                      <button
                        type="button"
                        onClick={envoyerLotVersApp}
                        className="ml-2 text-xs font-bold text-red-600 underline"
                      >
                        Échec de l&apos;envoi à l&apos;appli — renvoyer
                      </button>
                    )}
                  </p>
                  {nbSucces > 0 &&
                    (fusionEnCours ? (
                      <span className="text-xs font-semibold text-slate-400">Préparation du PDF…</span>
                    ) : fusionErreur ? (
                      <span className="text-xs font-semibold text-red-600" title={fusionErreur}>
                        Échec de la fusion — ouvre les étiquettes une par une ci-dessus
                      </span>
                    ) : pdfFusionUrl ? (
                      <span className="flex items-center gap-2">
                        {pdfFusionEchecs > 0 && (
                          <span
                            className="text-xs font-semibold text-amber-600"
                            title="Étiquette(s) pas encore prête(s) côté transporteur au moment de la fusion — réessaie 'Ouvrir' sur la ligne concernée ci-dessus dans quelques secondes"
                          >
                            {pdfFusionEchecs} non incluse{pdfFusionEchecs > 1 ? 's' : ''}
                          </span>
                        )}
                        <a
                          href={pdfFusionUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => {
                            if (envoiApp === 'echec' || envoiApp === 'aucun') envoyerLotVersApp();
                          }}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          Ouvrir le PDF ({pdfFusionPages} étiquette{pdfFusionPages > 1 ? 's' : ''})
                        </a>
                        {commandesAvecPinsPerso.length > 0 && (
                          <a
                            href={`/pins-perso?commandes=${encodeURIComponent(commandesAvecPinsPerso.join(','))}`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-lg bg-pink-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-pink-700"
                          >
                            Pin&apos;s perso ({commandesAvecPinsPerso.length} commande{commandesAvecPinsPerso.length > 1 ? 's' : ''})
                          </a>
                        )}
                      </span>
                    ) : null)}
                </div>
              )}
            </>
          )}
        </div>

        {expediteurPret && etape !== 'termine' && etape !== 'chargement' && (
          <div className="border-t border-slate-100 px-6 py-4">
            {etape === 'confirmation' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={lancer}
                  disabled={eligibles.length === 0}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-white hover:bg-amber-600 disabled:opacity-50"
                >
                  Confirmer — {formatPrix(totalEstime)} facturés
                  {eligiblesSansPrix.length > 0 && ` (+ ${eligiblesSansPrix.length} commande${eligiblesSansPrix.length > 1 ? 's' : ''})`}
                </button>
                <button
                  type="button"
                  onClick={() => setEtape('apercu')}
                  className="text-sm font-semibold text-slate-500 hover:underline"
                >
                  Annuler
                </button>
              </div>
            ) : etape === 'traitement' ? (
              <p className="text-sm font-semibold text-slate-500">Création en cours… ne ferme pas cette fenêtre.</p>
            ) : (
              <button
                type="button"
                onClick={() => setEtape('confirmation')}
                disabled={eligibles.length === 0}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                Créer les {eligibles.length} étiquette{eligibles.length > 1 ? 's' : ''}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
