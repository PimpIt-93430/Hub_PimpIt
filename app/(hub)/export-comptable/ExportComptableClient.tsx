'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { ajouterJours, dateEnISO, formatDureeHeures } from '../planning/dateUtils';
import {
  definirExclusionDimanche,
  enregistrerEtatExport,
  lireEtatsExport,
  type CleEtatExport,
  type EtatsExport,
} from './actions';
import {
  calculerSemainesProfil,
  HEURES_ECOLE_PAR_JOUR,
  joursCongesDuMois,
  joursMaladieDuMois,
  totalHeuresDimancheMoisProfil,
  totalHeuresEcoleMoisProfil,
  totalHeuresMoisProfil,
  type CongeCalcul,
  type JourCalendrier,
  type JourEcoleCalcul,
  type SemaineCalendrier,
  type ShiftCalcul,
} from './calcul';

/** Heures affichées d'un jour, en tenant compte d'une éventuelle correction manuelle (cf. retour
 * utilisateur : "il faudrait pouvoir faire des modifications des heures sur les jours avant
 * d'enregistrer en pdf") — ne touche jamais le planning réel, purement local à cet export (même
 * principe que les lignes du résumé mensuel, cf. plus bas). */
type EditionsCalendrier = Record<string, Record<string, number>>;

/** Absences aux cours (alternants), en heures par jour — demande du 2026-12-23 : « je mets absence
 * 4 h et au-dessus le temps travaillé ». Stockées à part (clé localStorage distincte) pour ne
 * jamais toucher aux heures déjà corrigées ; purement informatif, ne change aucun total. */
type AbsencesCours = Record<string, Record<string, number>>;

function totalAbsencesCoursMois(profileId: string, moisIso: string, absences: AbsencesCours): number {
  const prefixe = moisIso.slice(0, 7);
  const total = Object.entries(absences[profileId] ?? {})
    .filter(([d, h]) => d.startsWith(prefixe) && h > 0)
    .reduce((t, [, h]) => t + h, 0);
  return Math.round(total * 100) / 100;
}

function datesAbsencesCoursMois(profileId: string, moisIso: string, absences: AbsencesCours): string {
  const prefixe = moisIso.slice(0, 7);
  return Object.entries(absences[profileId] ?? {})
    .filter(([d, h]) => d.startsWith(prefixe) && h > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, h]) => {
      const dt = new Date(`${d}T00:00:00`);
      return `${dt.getDate()}/${dt.getMonth() + 1} (${formatDureeHeures(h)})`;
    })
    .join(', ');
}

function heuresJourResolues(profileId: string, jour: JourCalendrier, editions: EditionsCalendrier): number {
  const correction = editions[profileId]?.[jour.date];
  return correction ?? jour.heuresAffichees;
}

/** Heures d'école d'un jour, moins l'absence aux cours saisie (jamais sous 0) — demande du
 * 2026-12-23 : « il faut que ça mette école 7 h moins les absences dans le jour et le total de la
 * semaine change aussi ». */
function ecoleNetteJour(profileId: string, jour: JourCalendrier, absences: AbsencesCours): number {
  const absence = absences[profileId]?.[jour.date] ?? 0;
  return Math.max(0, jour.heuresEcole - absence);
}

/** Total d'une semaine affichée : heures travaillées (corrigées si édité) + heures d'école (cf.
 * retour utilisateur : "dans le total semaine faut compter les heures de cours avec"). */
function totalSemaineResolu(
  profileId: string,
  semaine: SemaineCalendrier,
  editions: EditionsCalendrier,
  absences: AbsencesCours,
): number {
  const total = semaine.jours.reduce(
    (t, j) => t + heuresJourResolues(profileId, j, editions) + ecoleNetteJour(profileId, j, absences),
    0,
  );
  return Math.round(total * 100) / 100;
}

/** Total du mois affiché (jours du mois strict uniquement, cf. calcul.ts) — corrections + école
 * incluses, cohérent avec totalSemaineResolu ci-dessus. */
function totalMoisResolu(
  profileId: string,
  semaines: SemaineCalendrier[],
  editions: EditionsCalendrier,
  absences: AbsencesCours,
): number {
  let total = 0;
  for (const s of semaines) {
    for (const j of s.jours) {
      if (j.horsMois) continue;
      total += heuresJourResolues(profileId, j, editions) + ecoleNetteJour(profileId, j, absences);
    }
  }
  return Math.round(total * 100) / 100;
}

type Role = 'admin' | 'employe';
type TypeContrat = 'manager' | 'employe' | 'alternant';

interface Profil {
  id: string;
  nom_complet: string;
  email: string;
  role: Role;
  type_contrat: TypeContrat;
}

interface InfoRh {
  profile_id: string;
  exclure_heures_dimanche: boolean | null;
  /** Forfait 35 h lundi → vendredi comme les admins, sans être admin (migration 0164). */
  forfait_35h?: boolean | null;
}

const HEURES_ADMIN_PAR_JOUR = 7;

const LIBELLE_TYPE: Record<string, string> = {
  admin: 'Admin',
  manager: 'Manager',
  employe: 'Employé',
  alternant: 'Alternant',
};

/** Semaine standard lundi → vendredi (cf. discussion 2026-08-28 : confirmé que le samedi ne compte
 * PAS comme jour travaillé pour les admins, contrairement aux jours ouvrables — concept distinct de
 * estJourOuvrable côté calcul.ts, qui lui inclut le samedi pour le décompte légal des congés pris). */
function estJourOuvre(dateIso: string): boolean {
  const jour = new Date(`${dateIso}T00:00:00`).getDay();
  return jour !== 0 && jour !== 6;
}

/** Dates ISO d'un mois (bornes incluses). */
function datesDuMoisStrict(debutIso: string): string[] {
  const debut = new Date(`${debutIso}T00:00:00`);
  const mois = debut.getMonth();
  const dates: string[] = [];
  let d = debut;
  while (d.getMonth() === mois) {
    dates.push(dateEnISO(d));
    d = ajouterJours(d, 1);
  }
  return dates;
}

function moisPrecedent(moisIso: string): string {
  const d = new Date(`${moisIso}T00:00:00`);
  return dateEnISO(new Date(d.getFullYear(), d.getMonth() - 1, 1));
}
function moisSuivant(moisIso: string): string {
  const d = new Date(`${moisIso}T00:00:00`);
  return dateEnISO(new Date(d.getFullYear(), d.getMonth() + 1, 1));
}
function libelleMois(moisIso: string): string {
  return new Date(`${moisIso}T00:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}
function libelleSemaineCourte(lundiIso: string): string {
  const d = new Date(`${lundiIso}T00:00:00`);
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

interface Ligne {
  id: string;
  nom: string;
  type: string;
  nbJoursPris: number;
  datesJoursPris: string;
  /** Absence maladie (retour utilisateur du 2026-10-27). Optionnels : absents des exports déjà
   * sauvegardés dans le navigateur avant cet ajout (complétés au chargement, cf. plus bas). */
  nbJoursMaladie?: number;
  datesJoursMaladie?: string;
  heuresDimanche: number;
  heuresEcole: number;
  heuresTravail: number;
  /** Ligne ajoutée à la main (cf. discussion 2026-08-28 : quelqu'un hors profils, ex. Louise
   * Gagliardi) plutôt que calculée depuis un profil réel — nom éditable, pas de recalcul au
   * changement de mois, supprimable. */
  manuelle?: boolean;
}

function calculerLignes(
  moisIso: string,
  profils: Profil[],
  exclusionParProfil: Map<string, boolean>,
  shifts: ShiftCalcul[],
  conges: CongeCalcul[],
  joursEcole: JourEcoleCalcul[],
  forfait35h: Set<string> = new Set(),
): Ligne[] {
  const joursMoisStrict = datesDuMoisStrict(moisIso);

  // Règle admin (cf. discussion 2026-08-28) : 7h forfaitaires pour chaque jour ouvré du mois
  // (lundi → vendredi), un total identique pour tous les admins, sans lien avec le planning réel —
  // ce forfait ne comporte déjà aucune heure de dimanche, donc jamais concerné par la redistribution
  // "exclure dimanche" (cf. calcul.ts, en-tête).
  const joursTravaillesAdmin = joursMoisStrict.filter(estJourOuvre).length;

  return profils.map((p) => {
    if (p.role === 'admin') {
      return {
        id: p.id,
        nom: p.nom_complet || p.email,
        type: LIBELLE_TYPE.admin,
        nbJoursPris: 0,
        datesJoursPris: '',
        nbJoursMaladie: 0,
        datesJoursMaladie: '',
        heuresDimanche: 0,
        heuresEcole: 0,
        heuresTravail: joursTravaillesAdmin * HEURES_ADMIN_PAR_JOUR,
      };
    }

    // Forfait 35 h sans être admin (demande du 2026-12-21, Camille) : 7 h par jour ouvré du mois,
    // sauf les jours de congé, de maladie et d'école (l'école reste comptée à part, 7 h par jour).
    if (forfait35h.has(p.id)) {
      const datesPrises = joursCongesDuMois(moisIso, p.id, conges);
      const datesMaladie = joursMaladieDuMois(moisIso, p.id, conges);
      const ecole = new Set(joursEcole.filter((j) => j.profile_id === p.id).map((j) => j.date));
      const absents = new Set([...datesPrises, ...datesMaladie]);
      const joursOuvres = joursMoisStrict.filter(estJourOuvre);
      const joursEcoleOuvres = joursOuvres.filter((d) => ecole.has(d) && !absents.has(d)).length;
      const joursTravailles = joursOuvres.filter((d) => !ecole.has(d) && !absents.has(d)).length;
      return {
        id: p.id,
        nom: p.nom_complet || p.email,
        type: LIBELLE_TYPE[p.type_contrat] ?? p.type_contrat,
        nbJoursPris: datesPrises.length,
        datesJoursPris: datesPrises.join(', '),
        nbJoursMaladie: datesMaladie.length,
        datesJoursMaladie: datesMaladie.join(', '),
        heuresDimanche: 0,
        heuresEcole: joursEcoleOuvres * HEURES_ADMIN_PAR_JOUR,
        heuresTravail: joursTravailles * HEURES_ADMIN_PAR_JOUR,
      };
    }

    const exclureDimanche = exclusionParProfil.get(p.id) ?? false;
    const semaines = calculerSemainesProfil({ debutMoisIso: moisIso, profileId: p.id, exclureDimanche, shifts, conges, joursEcole });
    const datesPrises = joursCongesDuMois(moisIso, p.id, conges);
    const datesMaladie = joursMaladieDuMois(moisIso, p.id, conges);

    return {
      id: p.id,
      nom: p.nom_complet || p.email,
      type: LIBELLE_TYPE[p.type_contrat] ?? p.type_contrat,
      nbJoursPris: datesPrises.length,
      datesJoursPris: datesPrises.join(', '),
      nbJoursMaladie: datesMaladie.length,
      datesJoursMaladie: datesMaladie.join(', '),
      heuresDimanche: totalHeuresDimancheMoisProfil(semaines),
      heuresEcole: totalHeuresEcoleMoisProfil(semaines),
      heuresTravail: totalHeuresMoisProfil(semaines),
    };
  });
}

// PDF via l'impression native du navigateur plutôt qu'une lib type @react-pdf/renderer (cf.
// discussion 2026-08-28 : "un joli pdf clair pas un vieux csv") — tenté d'abord avec
// @react-pdf/renderer, qui a bloqué l'onglet entier (page insensible, aucune interaction possible)
// lors de la génération côté navigateur ; retiré. Le moteur d'impression de Chrome est nettement
// plus robuste : une vue imprimable dédiée (cf. plus bas, "print:block hidden") + "Enregistrer en
// PDF" comme destination dans la boîte de dialogue d'impression du navigateur.

const JOURS_LABELS_COURTS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

function CelluleJour({
  jour,
  profileId,
  editable,
  editions,
  onModifierHeure,
  absenceCours,
  onModifierAbsence,
}: {
  jour: JourCalendrier;
  profileId: string;
  editable: boolean;
  editions: EditionsCalendrier;
  onModifierHeure: (dateIso: string, valeur: number) => void;
  absenceCours: number;
  onModifierAbsence: (dateIso: string, valeur: number) => void;
}) {
  const d = new Date(`${jour.date}T00:00:00`);
  const heures = heuresJourResolues(profileId, jour, editions);
  const [saisieAbsence, setSaisieAbsence] = useState(false);
  const ecoleNette = Math.max(0, jour.heuresEcole - absenceCours);
  return (
    <td
      className={`border-b border-slate-200 px-2 py-1.5 align-top ${jour.horsMois ? 'text-slate-300' : ''} ${
        jour.estDimanche && !jour.horsMois && jour.heuresReelles > 0 ? 'bg-amber-50' : ''
      }`}
    >
      {/* Date bien séparée des heures (cf. retour utilisateur : "on peut confondre c'est pas
          beau") — petite étiquette grise au-dessus d'un filet, les heures nettement plus grosses
          et en dessous. */}
      <div className="mb-1 border-b border-slate-100 pb-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-400">
        {d.getDate()}
      </div>
      {/* Jour d'école sans heure travaillée (cas courant) : "École 7h" prend directement la place
          du trait/de l'heure, plutôt que rester en petit dessous d'un "—" (cf. retour utilisateur :
          "faut que l'école 7h soit à la place du trait pas en dessous"). Si la personne a quand
          même une heure travaillée ce jour-là (école ET travail le même jour), on garde les deux
          affichés : l'heure au-dessus, "École" en étiquette dessous, comme avant. */}
      {jour.estEcole && jour.heuresEcole > 0 && heures <= 0 ? (
        <div className="text-sm font-bold text-cyan-600">École {formatDureeHeures(ecoleNette)}</div>
      ) : editable && !jour.horsMois ? (
        <input
          type="number"
          step="0.25"
          value={heures}
          onChange={(e) => onModifierHeure(jour.date, Number(e.target.value))}
          className="w-14 rounded border border-transparent bg-slate-50 px-1 py-0.5 text-sm font-bold text-slate-900 focus:border-indigo-300 focus:bg-white focus:outline-none"
        />
      ) : (
        <div className="text-sm font-bold">{heures > 0 ? formatDureeHeures(heures) : '—'}</div>
      )}
      <div className="mt-1 flex flex-col gap-0.5 text-[9px] font-semibold leading-tight">
        {jour.estEcole && heures > 0 && <span className="text-cyan-600">École {formatDureeHeures(ecoleNette)}</span>}
        {jour.estConge && <span className="text-red-500">Congé</span>}
        {jour.estMaladie && <span className="text-purple-600">Maladie</span>}
        {jour.estDimanche && jour.heuresReelles > 0 && <span className="text-amber-600">Dimanche</span>}
        {!jour.horsMois && editable && (absenceCours > 0 || saisieAbsence) ? (
          <label className="flex items-center gap-1 text-orange-600">
            Abs. cours
            <input
              type="number"
              step="0.25"
              min="0"
              autoFocus={saisieAbsence && absenceCours <= 0}
              value={absenceCours || ''}
              onChange={(e) => onModifierAbsence(jour.date, Number(e.target.value))}
              onBlur={() => setSaisieAbsence(false)}
              className="w-10 rounded border border-orange-200 bg-orange-50 px-0.5 text-[10px] font-bold text-orange-700 focus:outline-none"
            />
            h
          </label>
        ) : !jour.horsMois && editable ? (
          <button
            type="button"
            onClick={() => setSaisieAbsence(true)}
            title="Ajouter une absence aux cours ce jour-là (n'efface pas les heures travaillées)"
            className="text-left text-slate-300 hover:text-orange-600 print:hidden"
          >
            + abs. cours
          </button>
        ) : (
          absenceCours > 0 && !jour.horsMois && <span className="text-orange-600">Absence cours {formatDureeHeures(absenceCours)}</span>
        )}
      </div>
    </td>
  );
}

function LegendeCalendrier() {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
      <span className="font-semibold text-slate-700">Légende :</span>
      <span>
        <span className="font-bold">Xh</span> — heures travaillées ce jour (dimanche redistribué si la case est cochée,
        modifiable à la main)
      </span>
      <span className="text-amber-600">Dimanche — dimanche travaillé</span>
      <span className="text-cyan-600">École — jour d&apos;école (compté dans le total semaine)</span>
      <span className="text-red-500">Congé — congé posé</span>
      <span className="text-purple-600">Maladie — absence maladie</span>
      <span className="text-orange-600">Absence cours — heures d&apos;absence injustifiée, retirées de l&apos;école du jour</span>
    </div>
  );
}

function CarteCalendrierEmploye({
  profil,
  semaines,
  heuresEcoleMois,
  exclureDimanche,
  enCoursBascule,
  onBasculerExclusion,
  editable,
  editions,
  onModifierHeure,
  onReinitialiserEditions,
  moisIso,
  absences,
  onModifierAbsence,
  valide,
  onBasculerValidation,
}: {
  /** Calendrier validé (demande du 2026-12-23) : carte en vert, plus de saisie tant qu'on ne
   * dévalide pas. Conservé dans ce navigateur, par mois, comme le reste de l'export. */
  valide: boolean;
  onBasculerValidation?: (valeur: boolean) => void;
  moisIso: string;
  absences: AbsencesCours;
  onModifierAbsence: (dateIso: string, valeur: number) => void;
  profil: Profil;
  semaines: SemaineCalendrier[];
  heuresEcoleMois: number;
  exclureDimanche: boolean;
  enCoursBascule: boolean;
  onBasculerExclusion: (valeur: boolean) => void;
  editable: boolean;
  editions: EditionsCalendrier;
  onModifierHeure: (dateIso: string, valeur: number) => void;
  onReinitialiserEditions: () => void;
}) {
  const totalMois = totalMoisResolu(profil.id, semaines, editions, absences);
  const aDesCorrections = Object.keys(editions[profil.id] ?? {}).length > 0;
  const ecoleMoisNette = semaines
    .flatMap((s) => s.jours)
    .reduce((t, j) => t + (!j.horsMois ? ecoleNetteJour(profil.id, j, absences) : 0), 0);
  return (
    <div
      className={`mb-6 overflow-hidden rounded-[16px] border shadow-sm print:break-inside-avoid print:rounded-none print:border-0 print:shadow-none ${
        valide ? 'border-emerald-400 bg-emerald-50/60 ring-1 ring-emerald-300' : 'border-slate-200 bg-white'
      }`}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 print:bg-transparent ${
          valide ? 'border-emerald-200 bg-emerald-100' : 'border-slate-100 bg-slate-50'
        }`}
      >
        <div>
          <span className="text-sm font-bold text-slate-900">{profil.nom_complet || profil.email}</span>
          {valide && (
            <span className="ml-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
              ✓ Validé
            </span>
          )}
          <span className="ml-2 text-xs text-slate-400">{LIBELLE_TYPE[profil.type_contrat]}</span>
        </div>
        <div className="flex items-center gap-3 print:hidden">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
            <input
              type="checkbox"
              checked={exclureDimanche}
              disabled={enCoursBascule || valide}
              onChange={(e) => onBasculerExclusion(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300"
            />
            Ne pas compter les dimanches
          </label>
          {aDesCorrections && !valide && (
            <button
              type="button"
              onClick={onReinitialiserEditions}
              title="Annule les corrections manuelles des heures pour cette personne ce mois-ci"
              className="text-xs font-semibold text-slate-400 underline decoration-dotted hover:text-slate-600"
            >
              Réinitialiser les heures
            </button>
          )}
          <span className="text-xs font-bold text-indigo-600">Total mois : {formatDureeHeures(totalMois)}</span>
        </div>
        <span className="hidden text-xs font-bold text-slate-700 print:inline">Total mois : {formatDureeHeures(totalMois)}</span>
      </div>

      <table className="w-full border-collapse text-left text-[11px]">
        <thead>
          <tr className="bg-slate-900 text-white">
            <th className="px-2 py-1 font-semibold">Semaine</th>
            {JOURS_LABELS_COURTS.map((l) => (
              <th key={l} className="px-2 py-1 font-semibold">
                {l}
              </th>
            ))}
            <th className="px-2 py-1 font-semibold">Total</th>
          </tr>
        </thead>
        <tbody>
          {semaines.map((s, i) => (
            <tr key={s.lundiIso} className={i % 2 === 1 ? 'bg-slate-50' : undefined}>
              <td className="border-b border-slate-200 px-2 py-1.5 font-semibold text-slate-500">
                {libelleSemaineCourte(s.lundiIso)}
              </td>
              {s.jours.map((j) => (
                <CelluleJour
                  key={j.date}
                  jour={j}
                  profileId={profil.id}
                  editable={editable && !valide}
                  editions={editions}
                  onModifierHeure={onModifierHeure}
                  absenceCours={absences[profil.id]?.[j.date] ?? 0}
                  onModifierAbsence={onModifierAbsence}
                />
              ))}
              <td className="border-b border-slate-200 px-2 py-1.5 align-top">
                <div className="text-xs font-bold text-indigo-700">{formatDureeHeures(totalSemaineResolu(profil.id, s, editions, absences))}</div>
                {s.alerteRedistributionImpossible && (
                  <div className="mt-0.5 text-[9px] font-semibold text-amber-600">⚠ dimanche seul, à vérifier</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {heuresEcoleMois > 0 && (
        <div className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
          Dont {formatDureeHeures(ecoleMoisNette)} d&apos;école ce mois — déjà comptée dans le total.
        </div>
      )}
      {totalAbsencesCoursMois(profil.id, moisIso, absences) > 0 && (
        <div className="border-t border-slate-100 px-4 py-2 text-[11px] font-semibold text-orange-600">
          Absences injustifiées aux cours : {formatDureeHeures(totalAbsencesCoursMois(profil.id, moisIso, absences))} —{' '}
          {datesAbsencesCoursMois(profil.id, moisIso, absences)} (déjà déduites des heures d&apos;école et du total).
        </div>
      )}
      {onBasculerValidation && (
        <div className="flex justify-end border-t border-slate-100 px-4 py-2.5 print:hidden">
          {valide ? (
            <button
              type="button"
              onClick={() => onBasculerValidation(false)}
              className="rounded-[10px] border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
            >
              Dévalider
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onBasculerValidation(true)}
              className="rounded-[10px] bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500"
            >
              ✓ Valider
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** État de l'export partagé entre tous les admins (table export_comptable_etats, cf. demande du
 * 2026-12-23 : « quand on fait une modif faudrait que ça fasse pour tout le monde »). La valeur
 * de la base l'emporte ; si la base n'a encore rien pour ce mois, l'ancienne sauvegarde de ce
 * navigateur (localStorage) est reprise puis envoyée en base, pour ne rien perdre de ce qui avait
 * déjà été rempli. Chaque modification part en base (~0,5 s après), et les modifications des
 * autres admins arrivent par `distant` (relu toutes les 15 s et au retour sur l'onglet), sauf
 * pendant qu'une modification locale est en cours d'envoi. */
function useEtatPartage<T>({
  moisIso,
  cle,
  initialServeur,
  distant,
  defaut,
  normaliser,
  cleLocale,
}: {
  moisIso: string;
  cle: CleEtatExport;
  initialServeur: { valeur: unknown; updated_at: string } | undefined;
  distant: { valeur: unknown; updated_at: string } | undefined;
  defaut: () => T;
  normaliser: (brut: unknown) => T;
  cleLocale: string;
}): [T, (calcul: (prec: T) => T) => void] {
  const [valeur, setValeur] = useState<T>(() => (initialServeur ? normaliser(initialServeur.valeur) : defaut()));
  const [moisCharge, setMoisCharge] = useState(moisIso);
  const valeurRef = useRef(valeur);
  const versionRef = useRef<string | null>(initialServeur?.updated_at ?? null);
  const enAttenteRef = useRef<{ minuteur: ReturnType<typeof setTimeout>; envoi: () => void } | null>(null);
  const envoisEnCoursRef = useRef(0);

  // Changement de mois : on repart de ce que le serveur a renvoyé pour le nouveau mois.
  if (moisCharge !== moisIso) {
    const v = initialServeur ? normaliser(initialServeur.valeur) : defaut();
    setMoisCharge(moisIso);
    setValeur(v);
  }

  const envoyer = (mois: string, v: T) => {
    envoisEnCoursRef.current += 1;
    enregistrerEtatExport(mois, cle, v)
      .then((version) => {
        if (mois === moisIso) versionRef.current = version;
      })
      .catch((e) => console.error('[export-comptable] enregistrement', cle, e))
      .finally(() => {
        envoisEnCoursRef.current -= 1;
      });
  };

  useEffect(() => {
    valeurRef.current = initialServeur ? normaliser(initialServeur.valeur) : defaut();
    versionRef.current = initialServeur?.updated_at ?? null;
    if (!initialServeur) {
      // Rien en base pour ce mois : reprise de l'ancienne sauvegarde de ce navigateur.
      try {
        const sauvegarde = localStorage.getItem(cleLocale);
        if (sauvegarde) {
          const v = normaliser(JSON.parse(sauvegarde));
          valeurRef.current = v;
          setValeur(v);
          envoyer(moisIso, v);
        }
      } catch {
        /* sauvegarde illisible : on garde le calcul */
      }
    }
    return () => {
      // Modification encore en attente au moment de quitter le mois : on l'envoie tout de suite.
      if (enAttenteRef.current) {
        clearTimeout(enAttenteRef.current.minuteur);
        enAttenteRef.current.envoi();
        enAttenteRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moisIso]);

  // Modification faite par un autre admin.
  useEffect(() => {
    if (!distant || distant.updated_at === versionRef.current) return;
    if (enAttenteRef.current || envoisEnCoursRef.current > 0) return;
    versionRef.current = distant.updated_at;
    const v = normaliser(distant.valeur);
    valeurRef.current = v;
    setValeur(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [distant]);

  const modifier = (calcul: (prec: T) => T) => {
    const suivant = calcul(valeurRef.current);
    valeurRef.current = suivant;
    setValeur(suivant);
    try {
      localStorage.setItem(cleLocale, JSON.stringify(suivant));
    } catch {
      /* navigation privée / quota dépassé */
    }
    if (enAttenteRef.current) clearTimeout(enAttenteRef.current.minuteur);
    const mois = moisIso;
    const envoi = () => envoyer(mois, valeurRef.current);
    enAttenteRef.current = {
      envoi,
      minuteur: setTimeout(() => {
        enAttenteRef.current = null;
        envoi();
      }, 500),
    };
  };

  return [valeur, modifier];
}

export function ExportComptableClient({
  moisIso,
  profils,
  informationsRh,
  shifts,
  conges,
  joursEcole,
  etatsPartages,
  profilsExclus,
}: {
  moisIso: string;
  etatsPartages: EtatsExport;
  /** Personnes cochées « Ne pas faire apparaître dans l'export comptable » : leur ligne est aussi
   * retirée d'un résumé déjà enregistré. */
  profilsExclus: string[];
  profils: Profil[];
  informationsRh: InfoRh[];
  shifts: ShiftCalcul[];
  conges: CongeCalcul[];
  joursEcole: JourEcoleCalcul[];
}) {
  const router = useRouter();

  // Relecture régulière de l'état partagé (modifications des autres admins).
  const [etatsDistants, setEtatsDistants] = useState<EtatsExport>(etatsPartages);
  useEffect(() => {
    setEtatsDistants(etatsPartages);
    let actif = true;
    const relire = () => {
      if (document.visibilityState !== 'visible') return;
      lireEtatsExport(moisIso)
        .then((e) => {
          if (actif) setEtatsDistants(e);
        })
        .catch(() => {});
    };
    const minuteur = setInterval(relire, 15000);
    window.addEventListener('focus', relire);
    return () => {
      actif = false;
      clearInterval(minuteur);
      window.removeEventListener('focus', relire);
    };
  }, [moisIso, etatsPartages]);
  const [vue, setVue] = useState<'resume' | 'calendrier'>('resume');

  // État local optimiste pour la case "exclure dimanche" (cf. definirExclusionDimanche) — reflète
  // tout de suite le clic, resynchronisé avec la base via router.refresh() derrière.
  const [exclusionLocale, setExclusionLocale] = useState<Map<string, boolean>>(
    () => new Map(informationsRh.map((r) => [r.profile_id, r.exclure_heures_dimanche ?? false])),
  );
  const [profilEnCoursBascule, setProfilEnCoursBascule] = useState<string | null>(null);
  const [, demarrerBascule] = useTransition();

  useEffect(() => {
    setExclusionLocale(new Map(informationsRh.map((r) => [r.profile_id, r.exclure_heures_dimanche ?? false])));
  }, [informationsRh]);

  const basculerExclusion = (profileId: string, valeur: boolean) => {
    setExclusionLocale((m) => new Map(m).set(profileId, valeur));
    setProfilEnCoursBascule(profileId);
    demarrerBascule(async () => {
      try {
        await definirExclusionDimanche(profileId, valeur);
        router.refresh();
      } finally {
        setProfilEnCoursBascule(null);
      }
    });
  };

  const forfait35h = useMemo(
    () => new Set(informationsRh.filter((r) => r.forfait_35h).map((r) => r.profile_id)),
    [informationsRh],
  );

  const lignesCalculees = useMemo(
    () => calculerLignes(moisIso, profils, exclusionLocale, shifts, conges, joursEcole, forfait35h),
    [moisIso, profils, exclusionLocale, shifts, conges, joursEcole, forfait35h],
  );

  const semainesParProfil = useMemo(() => {
    const map = new Map<string, SemaineCalendrier[]>();
    for (const p of profils) {
      if (p.role === 'admin') continue; // forfait fixe, pas de vrai calendrier hebdo (cf. calculerLignes)
      const semaines = calculerSemainesProfil({
        debutMoisIso: moisIso,
        profileId: p.id,
        exclureDimanche: exclusionLocale.get(p.id) ?? false,
        shifts,
        conges,
        joursEcole,
      });
      map.set(p.id, semaines);
    }
    return map;
  }, [moisIso, profils, exclusionLocale, shifts, conges, joursEcole]);

  // Corrections manuelles des heures par jour (vue calendrier) — n'affectent jamais le vrai
  // planning, uniquement cet export ; partagées entre admins comme le reste (cf. useEtatPartage).
  const objet = <V,>(brut: unknown): V => (brut && typeof brut === 'object' && !Array.isArray(brut) ? (brut as V) : ({} as V));

  const [editionsCalendrier, modifierEditionsCalendrier] = useEtatPartage<EditionsCalendrier>({
    moisIso,
    cle: 'calendrier',
    initialServeur: etatsPartages.calendrier,
    distant: etatsDistants.calendrier,
    defaut: () => ({}),
    normaliser: objet,
    cleLocale: `export-comptable:calendrier:${moisIso}`,
  });

  const modifierHeureCalendrier = (profileId: string, dateIso: string, valeur: number) => {
    modifierEditionsCalendrier((prev) => ({ ...prev, [profileId]: { ...prev[profileId], [dateIso]: valeur } }));
  };

  const [valides, modifierValides] = useEtatPartage<Record<string, boolean>>({
    moisIso,
    cle: 'valides',
    initialServeur: etatsPartages.valides,
    distant: etatsDistants.valides,
    defaut: () => ({}),
    normaliser: objet,
    cleLocale: `export-comptable:valides:${moisIso}`,
  });

  const basculerValidation = (profileId: string, valeur: boolean) => {
    modifierValides((prev) => {
      const suivant = { ...prev };
      if (valeur) suivant[profileId] = true;
      else delete suivant[profileId];
      return suivant;
    });
  };

  const [absencesCours, modifierAbsences] = useEtatPartage<AbsencesCours>({
    moisIso,
    cle: 'absences',
    initialServeur: etatsPartages.absences,
    distant: etatsDistants.absences,
    defaut: () => ({}),
    normaliser: objet,
    cleLocale: `export-comptable:absences-cours:${moisIso}`,
  });

  const modifierAbsenceCours = (profileId: string, dateIso: string, valeur: number) => {
    modifierAbsences((prev) => {
      const duProfil = { ...prev[profileId] };
      if (valeur > 0) duProfil[dateIso] = valeur;
      else delete duProfil[dateIso];
      return { ...prev, [profileId]: duProfil };
    });
  };

  const reinitialiserEditionsCalendrier = (profileId: string) => {
    modifierEditionsCalendrier((prev) => {
      const suivant = { ...prev };
      delete suivant[profileId];
      return suivant;
    });
  };

  // Résumé mensuel : une fois enregistré pour un mois, il ne se recalcule plus tout seul tant que
  // personne ne clique sur « Recalculer » (sinon un edit manuel pourrait être écrasé).
  interface Etat {
    lignes: Ligne[];
    notes: string;
  }

  const normaliserResume = (brut: unknown): Etat => {
    const defaut: Etat = { lignes: lignesCalculees, notes: '' };
    if (!brut) return defaut;
    // Ancien format (avant l'ajout des notes) : un tableau de lignes brut.
    const etatSauve = Array.isArray(brut) ? { lignes: brut as Ligne[], notes: '' } : (brut as Etat);
    if (!Array.isArray(etatSauve.lignes)) return defaut;
    // Export sauvegardé avant l'ajout de l'absence maladie : on complète ces deux champs depuis le
    // calcul, sans toucher aux autres modifications manuelles.
    const exclus = new Set(profilsExclus);
    return {
      notes: etatSauve.notes ?? '',
      lignes: etatSauve.lignes.filter((l) => l.manuelle || !exclus.has(l.id)).map((l) => {
        if (l.nbJoursMaladie !== undefined) return l;
        const calculee = lignesCalculees.find((c) => c.id === l.id);
        return { ...l, nbJoursMaladie: calculee?.nbJoursMaladie ?? 0, datesJoursMaladie: calculee?.datesJoursMaladie ?? '' };
      }),
    };
  };

  const [etat, modifierEtat] = useEtatPartage<Etat>({
    moisIso,
    cle: 'resume',
    initialServeur: etatsPartages.resume,
    distant: etatsDistants.resume,
    defaut: () => ({ lignes: lignesCalculees, notes: '' }),
    normaliser: normaliserResume,
    cleLocale: `export-comptable:${moisIso}`,
  });
  const { lignes, notes } = etat;
  const [moisAffiche, setMoisAffiche] = useState(moisIso);
  const [confirmerRecalcul, setConfirmerRecalcul] = useState(false);
  if (moisAffiche !== moisIso) {
    setMoisAffiche(moisIso);
    setConfirmerRecalcul(false);
  }

  const sauvegarder = (nouvelEtat: Etat) => modifierEtat(() => nouvelEtat);

  const modifier = (id: string, patch: Partial<Ligne>) => {
    sauvegarder({ ...etat, lignes: lignes.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
  };

  const modifierNotes = (texte: string) => sauvegarder({ ...etat, notes: texte });

  const recalculer = () => sauvegarder({ lignes: lignesCalculees, notes });

  // Ligne manuelle (cf. discussion 2026-08-28) : pour quelqu'un hors profils (ex. Louise Gagliardi,
  // pas dans l'équipe) ou une correction ponctuelle — tout est éditable, y compris le nom.
  const ajouterLigne = () => {
    sauvegarder({
      ...etat,
      lignes: [
        ...lignes,
        {
          id: `manuelle-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          nom: '',
          type: '—',
          nbJoursPris: 0,
          datesJoursPris: '',
          nbJoursMaladie: 0,
          datesJoursMaladie: '',
          heuresDimanche: 0,
          heuresEcole: 0,
          heuresTravail: 0,
          manuelle: true,
        },
      ],
    });
  };

  const supprimerLigne = (id: string) => {
    sauvegarder({ ...etat, lignes: lignes.filter((l) => l.id !== id) });
  };

  return (
    <div>
      <style>{'@page { size: A4 landscape; margin: 14mm; }'}</style>

      {/* Vue imprimable "Résumé mensuel" (cf. discussion 2026-08-28 : "un joli pdf clair") —
          statique, sans les contrôles d'édition, visible uniquement à l'impression quand cette vue
          est active ("Imprimer / PDF" → destination "Enregistrer en PDF" du navigateur). */}
      {vue === 'resume' && (
        <div className="hidden print:block">
          <h1 className="mb-1 text-xl font-bold text-slate-900">Export comptable — {libelleMois(moisIso)}</h1>
          <p className="mb-4 text-xs text-slate-500">
            Pimp It — heures et jours de congé par personne · généré le{' '}
            {new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th className="px-2 py-1.5 font-semibold">Nom</th>
                <th className="px-2 py-1.5 font-semibold">Type</th>
                <th className="px-2 py-1.5 font-semibold">Nb jours pris</th>
                <th className="px-2 py-1.5 font-semibold">Dates jours pris</th>
                <th className="px-2 py-1.5 font-semibold">Jours maladie</th>
                <th className="px-2 py-1.5 font-semibold">Dates maladie</th>
                <th className="px-2 py-1.5 font-semibold">Heures dim.</th>
                <th className="px-2 py-1.5 font-semibold">Heures école</th>
                <th className="px-2 py-1.5 font-semibold">Abs. cours</th>
                <th className="px-2 py-1.5 font-semibold">Heures travail</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l, i) => (
                <tr key={l.id} className={i % 2 === 1 ? 'bg-slate-50' : undefined}>
                  <td className="border-b border-slate-200 px-2 py-1.5 font-semibold">{l.nom || '—'}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.type}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.nbJoursPris}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.datesJoursPris || '—'}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.nbJoursMaladie ?? 0}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.datesJoursMaladie || '—'}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.heuresDimanche}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.heuresEcole}</td>
                  <td className="border-b border-slate-200 px-2 py-1.5">
                    {totalAbsencesCoursMois(l.id, moisIso, absencesCours) > 0
                      ? `${totalAbsencesCoursMois(l.id, moisIso, absencesCours)} (${datesAbsencesCoursMois(l.id, moisIso, absencesCours)})`
                      : '—'}
                  </td>
                  <td className="border-b border-slate-200 px-2 py-1.5">{l.heuresTravail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {notes.trim() && (
            <div className="mt-6">
              <h2 className="mb-1.5 text-sm font-bold text-slate-900">Notes</h2>
              <p className="whitespace-pre-wrap text-xs text-slate-700">{notes}</p>
            </div>
          )}
        </div>
      )}

      {/* Vue imprimable "Calendrier" — un bloc par employé, saut de page entre chacun (cf. retour
          utilisateur : "on voit tout le mois d'un employé sur chaque semaine... ensuite on passe à
          l'autre employé"). */}
      {vue === 'calendrier' && (
        <div className="hidden print:block">
          <h1 className="mb-1 text-xl font-bold text-slate-900">Calendrier comptable — {libelleMois(moisIso)}</h1>
          <p className="mb-3 text-xs text-slate-500">
            Pimp It · généré le {new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <LegendeCalendrier />
          {profils
            .filter((p) => p.role !== 'admin' && !forfait35h.has(p.id))
            .map((p, i, arr) => (
              <div key={p.id} className={i < arr.length - 1 ? 'print:break-after-page' : ''}>
                <CarteCalendrierEmploye
                  profil={p}
                  semaines={semainesParProfil.get(p.id) ?? []}
                  heuresEcoleMois={totalHeuresEcoleMoisProfil(semainesParProfil.get(p.id) ?? [])}
                  exclureDimanche={exclusionLocale.get(p.id) ?? false}
                  enCoursBascule={false}
                  onBasculerExclusion={() => {}}
                  editable={false}
                  editions={editionsCalendrier}
                  onModifierHeure={() => {}}
                  onReinitialiserEditions={() => {}}
                  moisIso={moisIso}
                  absences={absencesCours}
                  onModifierAbsence={() => {}}
                  valide={valides[p.id] ?? false}
                />
              </div>
            ))}
        </div>
      )}

      <div className="print:hidden">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-[10px] border border-slate-200 bg-white px-1.5 py-1.5 shadow-sm">
            <button
              type="button"
              onClick={() => router.push(`/export-comptable?mois=${moisPrecedent(moisIso)}`)}
              className="rounded-md px-2 py-1 text-slate-400 hover:bg-slate-100"
            >
              ‹
            </button>
            <span className="px-2 text-sm font-semibold capitalize text-slate-800">{libelleMois(moisIso)}</span>
            <button
              type="button"
              onClick={() => router.push(`/export-comptable?mois=${moisSuivant(moisIso)}`)}
              className="rounded-md px-2 py-1 text-slate-400 hover:bg-slate-100"
            >
              ›
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-[10px] border border-slate-200 bg-white px-1.5 py-1.5 shadow-sm">
            <button
              type="button"
              onClick={() => setVue('resume')}
              className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${
                vue === 'resume' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              Résumé mensuel
            </button>
            <button
              type="button"
              onClick={() => setVue('calendrier')}
              className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${
                vue === 'calendrier' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              Calendrier détaillé
            </button>
          </div>

          <div className="flex items-center gap-2">
            {vue === 'resume' &&
              (confirmerRecalcul ? (
                <>
                  <span className="text-xs font-semibold text-amber-600">Écrase tes modifs pour ce mois —</span>
                  <button
                    type="button"
                    onClick={() => {
                      recalculer();
                      setConfirmerRecalcul(false);
                    }}
                    className="rounded-[10px] bg-amber-500 px-3 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-amber-600"
                  >
                    Confirmer
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmerRecalcul(false)}
                    className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-[13px] font-semibold text-slate-500 shadow-sm hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmerRecalcul(true)}
                  title="Recalcule ce mois depuis le planning/congés réels — écrase tes modifications manuelles"
                  className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-[13px] font-semibold text-slate-500 shadow-sm hover:bg-slate-50"
                >
                  Recalculer
                </button>
              ))}
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-[10px] bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500"
            >
              Imprimer / PDF
            </button>
          </div>
        </div>

        {vue === 'resume' ? (
          <>
            <p className="mb-4 -mt-2 text-xs text-slate-400">
              Tes modifications pour ce mois sont conservées dans ce navigateur (même après rechargement).
            </p>

            <div className="overflow-hidden rounded-[20px] border border-slate-200 bg-white shadow-sm">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">Nom</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Ne pas compter dim.</th>
                    <th className="px-4 py-3">Nb jours pris</th>
                    <th className="px-4 py-3">Dates jours pris</th>
                    <th className="px-4 py-3">Jours maladie</th>
                    <th className="px-4 py-3">Dates maladie</th>
                    <th className="px-4 py-3">Heures dimanche</th>
                    <th className="px-4 py-3">Heures école</th>
                    <th className="px-4 py-3" title="Saisies dans le calendrier détaillé (+ abs. cours)">Abs. cours</th>
                    <th className="px-4 py-3">Heures travail</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((l) => (
                    <tr key={l.id} className="border-b border-slate-50 last:border-0">
                      <td className="px-4 py-2.5 font-semibold text-slate-800">
                        {l.manuelle ? (
                          <input
                            value={l.nom}
                            onChange={(e) => modifier(l.id, { nom: e.target.value })}
                            placeholder="Nom"
                            className="w-full min-w-[140px] rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm font-semibold focus:border-indigo-300 focus:bg-white focus:outline-none"
                          />
                        ) : (
                          l.nom
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500">{l.type}</td>
                      <td className="px-4 py-2.5 text-center">
                        {!l.manuelle && l.type !== LIBELLE_TYPE.admin && (
                          <input
                            type="checkbox"
                            checked={exclusionLocale.get(l.id) ?? false}
                            disabled={profilEnCoursBascule === l.id}
                            onChange={(e) => basculerExclusion(l.id, e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300"
                          />
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="1"
                          value={l.nbJoursPris}
                          onChange={(e) => modifier(l.id, { nbJoursPris: Number(e.target.value) })}
                          className="w-20 rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          value={l.datesJoursPris}
                          onChange={(e) => modifier(l.id, { datesJoursPris: e.target.value })}
                          placeholder="—"
                          className="w-full min-w-[180px] rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="1"
                          value={l.nbJoursMaladie ?? 0}
                          onChange={(e) => modifier(l.id, { nbJoursMaladie: Number(e.target.value) })}
                          className="w-20 rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          value={l.datesJoursMaladie ?? ''}
                          onChange={(e) => modifier(l.id, { datesJoursMaladie: e.target.value })}
                          placeholder="—"
                          className="w-full min-w-[140px] rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="0.25"
                          value={l.heuresDimanche}
                          onChange={(e) => modifier(l.id, { heuresDimanche: Number(e.target.value) })}
                          className="w-24 rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="0.25"
                          value={l.heuresEcole}
                          onChange={(e) => modifier(l.id, { heuresEcole: Number(e.target.value) })}
                          className="w-24 rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2.5 text-xs font-semibold text-orange-600">
                        {totalAbsencesCoursMois(l.id, moisIso, absencesCours) > 0 ? (
                          <span title={datesAbsencesCoursMois(l.id, moisIso, absencesCours)}>
                            {formatDureeHeures(totalAbsencesCoursMois(l.id, moisIso, absencesCours))}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          step="0.25"
                          value={l.heuresTravail}
                          onChange={(e) => modifier(l.id, { heuresTravail: Number(e.target.value) })}
                          className="w-24 rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => supprimerLigne(l.id)}
                          title="Supprimer cette ligne"
                          className="rounded-lg px-2 py-1 text-slate-300 hover:bg-red-50 hover:text-red-500"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                  {lignes.length === 0 && (
                    <tr>
                      <td colSpan={12} className="px-4 py-10 text-center text-sm text-slate-400">
                        Personne à afficher pour ce mois.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <button
                type="button"
                onClick={ajouterLigne}
                className="w-full border-t border-slate-100 px-4 py-3 text-left text-sm font-semibold text-indigo-600 hover:bg-slate-50"
              >
                + Ajouter une ligne
              </button>
            </div>

            <div className="mt-4 rounded-[20px] border border-slate-200 bg-white p-4 shadow-sm">
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-400">
                Notes (apparaissent à la fin du PDF)
              </label>
              <textarea
                value={notes}
                onChange={(e) => modifierNotes(e.target.value)}
                placeholder="Ex. congés d'une personne hors équipe sur d'autres mois, précision pour la compta…"
                rows={3}
                className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
              />
            </div>
          </>
        ) : (
          <>
            <p className="mb-3 -mt-2 text-xs text-slate-400">
              Clique sur les heures d&apos;un jour pour les corriger avant l&apos;export — conservé dans ce navigateur, jamais
              enregistré dans le vrai planning.
            </p>
            <LegendeCalendrier />
            {profils
              .filter((p) => p.role !== 'admin' && !forfait35h.has(p.id))
              .map((p) => (
                <CarteCalendrierEmploye
                  key={p.id}
                  profil={p}
                  semaines={semainesParProfil.get(p.id) ?? []}
                  heuresEcoleMois={totalHeuresEcoleMoisProfil(semainesParProfil.get(p.id) ?? [])}
                  exclureDimanche={exclusionLocale.get(p.id) ?? false}
                  enCoursBascule={profilEnCoursBascule === p.id}
                  onBasculerExclusion={(valeur) => basculerExclusion(p.id, valeur)}
                  editable
                  editions={editionsCalendrier}
                  onModifierHeure={(dateIso, valeur) => modifierHeureCalendrier(p.id, dateIso, valeur)}
                  onReinitialiserEditions={() => reinitialiserEditionsCalendrier(p.id)}
                  moisIso={moisIso}
                  absences={absencesCours}
                  valide={valides[p.id] ?? false}
                  onBasculerValidation={(valeur) => basculerValidation(p.id, valeur)}
                  onModifierAbsence={(dateIso, valeur) => {
                    const jour = (semainesParProfil.get(p.id) ?? []).flatMap((s) => s.jours).find((j) => j.date === dateIso);
                    const ecoleJour = jour?.heuresEcole ?? 0;
                    const avant = Math.min(ecoleJour, absencesCours[p.id]?.[dateIso] ?? 0);
                    const apres = Math.min(ecoleJour, Math.max(0, valeur));
                    const ligne = lignes.find((l) => l.id === p.id);
                    if (ligne && apres !== avant) {
                      modifier(p.id, { heuresEcole: Math.max(0, Math.round((ligne.heuresEcole - (apres - avant)) * 100) / 100) });
                    }
                    modifierAbsenceCours(p.id, dateIso, valeur);
                  }}
                />
              ))}
            {profils.filter((p) => p.role !== 'admin' && !forfait35h.has(p.id)).length === 0 && (
              <p className="py-10 text-center text-sm text-slate-400">Personne à afficher.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
