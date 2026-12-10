// Vérification du téléphone destinataire avant création d'une étiquette Sendcloud pour les
// commandes TikTok "Shipped by Seller" (cf. retour utilisateur du 2026-12-10 : pour les lockers
// Mondial Relay, le code d'ouverture arrive par SMS — l'e-mail TikTok est masqué, donc un numéro
// faux = colis impossible à retirer). Pas appliqué à La Poste (pas de SMS de retrait).
//
// TikTok envoie le numéro sous la forme "(+33)612345678" (constaté sur ~3 200 commandes, 90 jours)
// — parfois avec un 0 resté après l'indicatif ("(+596)0696…", invalide). On normalise donc en
// E.164 (+33612345678) avant l'envoi à Sendcloud, et on bloque ce qui reste inexploitable.

/** Indicatif → longueur min/max du numéro sans indicatif, et préfixes de mobiles (pour un simple
 * avertissement : un fixe ne reçoit pas le SMS de retrait). Préfixes absents = pas de contrôle. */
const PAYS: Record<string, { min: number; max: number; mobiles?: string[] }> = {
  '33': { min: 9, max: 9, mobiles: ['6', '7'] }, // France
  '32': { min: 8, max: 9, mobiles: ['4'] }, // Belgique
  '49': { min: 10, max: 11, mobiles: ['15', '16', '17'] }, // Allemagne
  '43': { min: 7, max: 13, mobiles: ['6'] }, // Autriche
  '31': { min: 9, max: 9, mobiles: ['6'] }, // Pays-Bas
  '34': { min: 9, max: 9, mobiles: ['6', '7'] }, // Espagne
  '39': { min: 9, max: 11, mobiles: ['3'] }, // Italie
  '351': { min: 9, max: 9, mobiles: ['9'] }, // Portugal
  '352': { min: 6, max: 11, mobiles: ['6'] }, // Luxembourg
  '41': { min: 9, max: 9, mobiles: ['7'] }, // Suisse
  '377': { min: 8, max: 9 }, // Monaco
  '44': { min: 10, max: 10, mobiles: ['7'] }, // Royaume-Uni
  '353': { min: 9, max: 9, mobiles: ['8'] }, // Irlande
  '262': { min: 9, max: 9, mobiles: ['69'] }, // Réunion / Mayotte
  '590': { min: 9, max: 9, mobiles: ['69'] }, // Guadeloupe
  '594': { min: 9, max: 9, mobiles: ['69'] }, // Guyane
  '596': { min: 9, max: 9, mobiles: ['69'] }, // Martinique
};

/** Pays de livraison (ISO) → indicatif, pour les numéros saisis sans indicatif ("0612…"). */
const INDICATIF_PAR_PAYS: Record<string, string> = {
  FR: '33', BE: '32', DE: '49', AT: '43', NL: '31', ES: '34', IT: '39', PT: '351', LU: '352',
  CH: '41', MC: '377', GB: '44', IE: '353', RE: '262', YT: '262', GP: '590', MQ: '596', GF: '594',
};

const INDICATIFS_CONNUS = Object.keys(PAYS).sort((a, b) => b.length - a.length);

export interface VerificationTelephone {
  ok: boolean;
  /** Numéro au format E.164 (+33612345678) à envoyer à Sendcloud — null si invalide. */
  normalise: string | null;
  erreur?: string;
  /** Non bloquant : numéro valide mais qui ne ressemble pas à un mobile. */
  avertissement?: string;
}

export function estShippedBySeller(moyenExpedition: string | null | undefined): boolean {
  return /shipped\s*by\s*seller/i.test(moyenExpedition ?? '');
}

export function verifierTelephone(brut: string | null | undefined, paysLivraison: string | null | undefined): VerificationTelephone {
  const nettoye = (brut ?? '').replace(/[\s().\-/]/g, '').replace(/^00/, '+');
  if (!nettoye) return { ok: false, normalise: null, erreur: 'numéro de téléphone manquant' };
  if (!/^\+?\d+$/.test(nettoye)) return { ok: false, normalise: null, erreur: `numéro illisible (« ${brut} »)` };

  let indicatif: string | undefined;
  let national: string;
  if (nettoye.startsWith('+')) {
    const chiffres = nettoye.slice(1);
    indicatif = INDICATIFS_CONNUS.find((c) => chiffres.startsWith(c));
    if (!indicatif) {
      // Indicatif hors liste : on garde tel quel si la longueur E.164 est plausible.
      if (chiffres.length < 8 || chiffres.length > 15) return { ok: false, normalise: null, erreur: `numéro invalide (« ${brut} »)` };
      return { ok: true, normalise: `+${chiffres}` };
    }
    // 0 de préfixe national resté après l'indicatif ("(+596)0696…") — retiré.
    national = chiffres.slice(indicatif.length).replace(/^0/, '');
  } else {
    if (!nettoye.startsWith('0')) return { ok: false, normalise: null, erreur: `indicatif pays manquant (« ${brut} »)` };
    indicatif = INDICATIF_PAR_PAYS[(paysLivraison ?? '').toUpperCase()];
    if (!indicatif) return { ok: false, normalise: null, erreur: `indicatif pays manquant (« ${brut} »)` };
    national = nettoye.slice(1);
  }

  const regle = PAYS[indicatif];
  if (national.length < regle.min || national.length > regle.max) {
    return { ok: false, normalise: null, erreur: `nombre de chiffres incorrect pour +${indicatif} (« ${brut} »)` };
  }

  const normalise = `+${indicatif}${national}`;
  if (regle.mobiles && !regle.mobiles.some((p) => national.startsWith(p))) {
    return { ok: true, normalise, avertissement: `${normalise} ne ressemble pas à un mobile — le SMS de retrait risque de ne pas arriver` };
  }
  return { ok: true, normalise };
}
