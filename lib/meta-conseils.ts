import { coutAchat, roas, type CampagneMeta, type Stats } from './meta-pubs';

/** Conseils « coupe / pousse » pour les pubs Meta (2026-12-18). Calcul pur, sans appel à Meta :
 * à partir des chiffres des 7 derniers jours (ROAS) et des 30 derniers jours (aucune vente).
 * Seuils réglables dans la table meta_pub_reglages. Le ROAS est celui que Meta s'attribue. */

export type Reglages = { roas_bas: number; roas_haut: number; pas_pct: number; depense_min_pause: number };

export const REGLAGES_DEFAUT: Reglages = { roas_bas: 1.8, roas_haut: 3, pas_pct: 20, depense_min_pause: 20 };

export type TypeObjet = 'campagne' | 'ensemble' | 'pub';

export type Conseil = {
  cle: string;
  objetId: string;
  objetType: TypeObjet;
  objetNom: string;
  /** Nom de la campagne (et de l'ensemble) pour situer l'objet. */
  contexte: string;
  champ: 'budget' | 'statut';
  avant: string;
  apres: string;
  action: 'monter' | 'baisser' | 'pause';
  raison: string;
};

/** Couleur de la pastille d'une ligne. */
export function pastille(s: Stats, r: Reglages): 'vert' | 'orange' | 'rouge' | 'gris' {
  if (s.depense < 1) return 'gris';
  if (s.achats === 0 && s.depense >= r.depense_min_pause / 2) return 'rouge';
  const x = roas(s);
  if (x >= r.roas_haut) return 'vert';
  if (x >= r.roas_bas) return 'orange';
  return 'rouge';
}

const eur = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} €`;
const fmtRoas = (s: Stats) => roas(s).toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** Nouveau budget arrondi à l'euro, jamais sous 1 €. */
function nouveauBudget(centimes: number, pct: number): number {
  return Math.max(100, Math.round((centimes * (1 + pct / 100)) / 100) * 100);
}

/** Dépense minimale sur 7 jours avant de juger un ROAS (sinon trop peu de données). */
const DEPENSE_MIN_JUGER = 15;
/** Achats minimum sur 7 jours avant de proposer de monter. */
const ACHATS_MIN_MONTER = 3;

function conseilBudget(
  objet: { id: string; nom: string; budgetCentimes: number | null },
  type: TypeObjet,
  contexte: string,
  s7: Stats,
  r: Reglages,
): Conseil | null {
  if (!objet.budgetCentimes || s7.depense < DEPENSE_MIN_JUGER) return null;
  const x = roas(s7);
  const cpa = coutAchat(s7);
  const detail = `ROAS ${fmtRoas(s7)} sur 7 jours (${eur(s7.depense)} dépensés, ${s7.achats} achats${cpa ? `, ${eur(cpa)} par achat` : ''})`;
  if (x < r.roas_bas) {
    const apres = nouveauBudget(objet.budgetCentimes, -r.pas_pct);
    if (apres >= objet.budgetCentimes) return null;
    return {
      cle: `budget-${objet.id}`,
      objetId: objet.id,
      objetType: type,
      objetNom: objet.nom,
      contexte,
      champ: 'budget',
      avant: String(objet.budgetCentimes),
      apres: String(apres),
      action: 'baisser',
      raison: `${detail} : sous ${r.roas_bas}, on baisse de ${r.pas_pct} %.`,
    };
  }
  if (x >= r.roas_haut && s7.achats >= ACHATS_MIN_MONTER) {
    return {
      cle: `budget-${objet.id}`,
      objetId: objet.id,
      objetType: type,
      objetNom: objet.nom,
      contexte,
      champ: 'budget',
      avant: String(objet.budgetCentimes),
      apres: String(nouveauBudget(objet.budgetCentimes, r.pas_pct)),
      action: 'monter',
      raison: `${detail} : au-dessus de ${r.roas_haut}, on monte de ${r.pas_pct} %.`,
    };
  }
  return null;
}

function conseilPause(id: string, type: TypeObjet, nom: string, contexte: string, raison: string): Conseil {
  return { cle: `statut-${id}`, objetId: id, objetType: type, objetNom: nom, contexte, champ: 'statut', avant: 'ACTIVE', apres: 'PAUSED', action: 'pause', raison };
}

/** Jours sans toucher à un budget après un changement : Meta réapprend, on le laisse faire. */
export const JOURS_APPRENTISSAGE = 3;

/** `arbre7` : l'arbre sur 7 jours ; `ensembles30` / `pubs30` : chiffres sur 30 jours par id ;
 * `budgetsRecents` : ids dont le budget a été changé il y a moins de JOURS_APPRENTISSAGE jours. */
export function calculerConseils(
  arbre7: CampagneMeta[],
  ensembles30: Map<string, Stats>,
  pubs30: Map<string, Stats>,
  r: Reglages,
  budgetsRecents: Set<string> = new Set(),
): Conseil[] {
  const conseils: Conseil[] = [];
  for (const c of arbre7) {
    if (c.effectif !== 'ACTIVE') continue;
    const actifs = c.ensembles.filter((e) => e.effectif === 'ACTIVE');

    if (c.stats.depense < 1 && actifs.length > 0) {
      conseils.push(conseilPause(c.id, 'campagne', c.nom, '', 'Active mais n’a rien dépensé en 7 jours : on la met en pause pour faire le ménage.'));
      continue;
    }
    // Budget sur la campagne : on juge la campagne entière.
    const cb = budgetsRecents.has(c.id) ? null : conseilBudget(c, 'campagne', '', c.stats, r);
    if (cb) conseils.push(cb);

    for (const e of actifs) {
      const s30 = ensembles30.get(e.id);
      if (s30 && s30.depense >= r.depense_min_pause && s30.achats === 0) {
        conseils.push(conseilPause(e.id, 'ensemble', e.nom, c.nom, `${eur(s30.depense)} dépensés en 30 jours sans aucune vente.`));
        continue;
      }
      const eb = budgetsRecents.has(e.id) ? null : conseilBudget(e, 'ensemble', c.nom, e.stats, r);
      if (eb) conseils.push(eb);

      const pubsActives = e.pubs.filter((p) => p.effectif === 'ACTIVE');
      if (pubsActives.length < 2) continue; // on ne coupe pas la dernière pub d'un ensemble
      for (const p of pubsActives) {
        const p30 = pubs30.get(p.id);
        const s = p30 ?? p.stats;
        if (s.depense >= r.depense_min_pause && (s.achats === 0 || roas(s) < 1)) {
          conseils.push(
            conseilPause(
              p.id,
              'pub',
              p.nom,
              `${c.nom} › ${e.nom}`,
              `${eur(s.depense)} dépensés en 30 jours pour ${s.achats} achat${s.achats > 1 ? 's' : ''} (ROAS ${fmtRoas(s)}).`,
            ),
          );
        }
      }
    }
  }
  return conseils;
}
