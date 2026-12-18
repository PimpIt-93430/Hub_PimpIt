'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { pastille, type Conseil, type Reglages, type TypeObjet } from '@/lib/meta-conseils';
import { roas, type CampagneMeta, type Stats } from '@/lib/meta-pubs';

import { eur, nombre, Pastille, StatutBadge } from '../format';
import { annulerChangementAction, appliquerChangementsAction, enregistrerReglagesAction, type Changement, type ResultatChangement } from './actions';

export type LigneHistorique = {
  id: string;
  objet_id: string;
  objet_type: TypeObjet;
  objet_nom: string;
  champ: 'budget' | 'statut';
  avant: string | null;
  apres: string;
  raison: string | null;
  fait_le: string;
  annule_le: string | null;
  profiles: { nom_complet: string | null } | null;
};

type Props = { campagnes: CampagneMeta[]; conseils: Conseil[]; reglages: Reglages; historique: LigneHistorique[]; nbEnApprentissage: number };

const valeurTexte = (champ: string, v: string | null) =>
  v == null ? '—' : champ === 'budget' ? `${eur(Number(v) / 100)}/j` : v === 'ACTIVE' ? 'Active' : 'En pause';

const ACTION_STYLE: Record<Conseil['action'], { libelle: string; classe: string }> = {
  monter: { libelle: '↑ Monter', classe: 'bg-emerald-50 text-emerald-700' },
  baisser: { libelle: '↓ Baisser', classe: 'bg-amber-50 text-amber-700' },
  pause: { libelle: '⏸ Pause', classe: 'bg-red-50 text-red-700' },
};

/** Édition en cours d'un objet : budget en euros (texte saisi) et/ou statut. */
type Edition = { budget?: string; statut?: 'ACTIVE' | 'PAUSED' };

export default function OptimiserClient({ campagnes, conseils, reglages, historique, nbEnApprentissage }: Props) {
  const router = useRouter();
  const [enCours, demarrer] = useTransition();
  const [coches, setCoches] = useState<Set<string>>(() => new Set(conseils.map((c) => c.cle)));
  const [editions, setEditions] = useState<Record<string, Edition>>({});
  const [aConfirmer, setAConfirmer] = useState<Changement[] | null>(null);
  const [resultats, setResultats] = useState<ResultatChangement[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  // Index des objets pour retrouver nom, type et valeur actuelle.
  const objets = useMemo(() => {
    const m = new Map<string, { type: TypeObjet; nom: string; budget: number | null; statut: string }>();
    for (const c of campagnes) {
      m.set(c.id, { type: 'campagne', nom: c.nom, budget: c.budgetCentimes, statut: c.statut });
      for (const e of c.ensembles) {
        m.set(e.id, { type: 'ensemble', nom: e.nom, budget: e.budgetCentimes, statut: e.statut });
        for (const p of e.pubs) m.set(p.id, { type: 'pub', nom: p.nom, budget: null, statut: p.statut });
      }
    }
    return m;
  }, [campagnes]);

  const changementsManuels = (): Changement[] => {
    const liste: Changement[] = [];
    for (const [id, ed] of Object.entries(editions)) {
      const o = objets.get(id);
      if (!o) continue;
      if (ed.budget !== undefined && o.budget != null) {
        const centimes = Math.round(Number(ed.budget.replace(',', '.')) * 100);
        if (Number.isFinite(centimes) && centimes !== o.budget)
          liste.push({ objetId: id, objetType: o.type, objetNom: o.nom, champ: 'budget', apres: String(centimes), raison: 'à la main' });
      }
      if (ed.statut && ed.statut !== o.statut) liste.push({ objetId: id, objetType: o.type, objetNom: o.nom, champ: 'statut', apres: ed.statut, raison: 'à la main' });
    }
    return liste;
  };
  const nbManuels = changementsManuels().length;

  const envoyer = (changements: Changement[]) => {
    setErreur(null);
    demarrer(async () => {
      try {
        const r = await appliquerChangementsAction(changements);
        setResultats(r);
        setAConfirmer(null);
        setEditions({});
        router.refresh();
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    });
  };

  const annuler = (id: string) => {
    if (!window.confirm('Remettre la valeur d’avant chez Meta ?')) return;
    setErreur(null);
    demarrer(async () => {
      try {
        const r = await annulerChangementAction(id);
        setResultats([r]);
        router.refresh();
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    });
  };

  const editer = (id: string, ed: Edition) => setEditions((prev) => ({ ...prev, [id]: { ...prev[id], ...ed } }));

  return (
    <div className="space-y-6">
      {erreur && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{erreur}</div>}
      {resultats && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
          <div className="mb-1 flex items-center justify-between">
            <p className="font-semibold text-slate-800">Envoyé à Meta</p>
            <button onClick={() => setResultats(null)} className="text-xs text-slate-400 hover:text-slate-600">Fermer</button>
          </div>
          <ul className="space-y-0.5">
            {resultats.map((r, i) => (
              <li key={i} className={r.ok ? 'text-emerald-700' : 'text-red-700'}>
                {r.ok ? '✓' : '✗'} {r.objetNom} : {r.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {aConfirmer && (
        <div className="rounded-2xl border-2 border-indigo-500 bg-indigo-50 p-4">
          <p className="mb-2 font-semibold text-indigo-900">À envoyer à Meta ({aConfirmer.length})</p>
          <ul className="mb-3 space-y-1 text-sm text-indigo-900">
            {aConfirmer.map((c) => {
              const o = objets.get(c.objetId);
              return (
                <li key={`${c.objetId}-${c.champ}`}>
                  <span className="font-medium">{c.objetNom}</span> :{' '}
                  {valeurTexte(c.champ, c.champ === 'budget' ? (o?.budget != null ? String(o.budget) : null) : (o?.statut ?? null))} →{' '}
                  <span className="font-semibold">{valeurTexte(c.champ, c.apres)}</span>
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2">
            <button
              disabled={enCours}
              onClick={() => envoyer(aConfirmer)}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {enCours ? 'Envoi…' : 'Confirmer et envoyer'}
            </button>
            <button disabled={enCours} onClick={() => setAConfirmer(null)} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* 1. Conseils */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-800">Ce que je ferais aujourd&apos;hui</h2>
            <p className="text-xs text-slate-400">
              ROAS Meta des 7 derniers jours : sous {nombre(reglages.roas_bas)} on baisse, au-dessus de {nombre(reglages.roas_haut)} on monte, de{' '}
              {reglages.pas_pct} %. Pause si {eur(reglages.depense_min_pause)} dépensés en 30 jours sans vente.
            </p>
            {nbEnApprentissage > 0 && (
              <p className="text-xs text-slate-400">
                {nbEnApprentissage} budget{nbEnApprentissage > 1 ? 's' : ''} changé{nbEnApprentissage > 1 ? 's' : ''} il y a moins de 3 jours : on les laisse apprendre, pas de conseil dessus.
              </p>
            )}
          </div>
          {conseils.length > 0 && (
            <button
              disabled={enCours || coches.size === 0}
              onClick={() =>
                setAConfirmer(
                  conseils
                    .filter((c) => coches.has(c.cle))
                    .map((c) => ({ objetId: c.objetId, objetType: c.objetType, objetNom: c.objetNom, champ: c.champ, apres: c.apres, raison: c.raison })),
                )
              }
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              Appliquer les {coches.size} conseils cochés
            </button>
          )}
        </div>
        {conseils.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-400">Rien à changer aujourd&apos;hui : tout est dans les clous.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {conseils.map((c) => (
              <li key={c.cle} className="flex items-start gap-3 py-2.5">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4"
                  checked={coches.has(c.cle)}
                  onChange={(e) =>
                    setCoches((prev) => {
                      const s = new Set(prev);
                      if (e.target.checked) s.add(c.cle);
                      else s.delete(c.cle);
                      return s;
                    })
                  }
                />
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${ACTION_STYLE[c.action].classe}`}>{ACTION_STYLE[c.action].libelle}</span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium text-slate-800">
                    {c.objetNom}{' '}
                    <span className="font-normal text-slate-500">
                      : {valeurTexte(c.champ, c.avant)} → <span className="font-semibold text-slate-800">{valeurTexte(c.champ, c.apres)}</span>
                    </span>
                  </p>
                  {c.contexte && <p className="truncate text-xs text-slate-400">{c.contexte}</p>}
                  <p className="text-xs text-slate-500">{c.raison}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 2. Réglage à la main */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-800">Budgets et pauses à la main</h2>
            <p className="text-xs text-slate-400">Chiffres des 7 derniers jours. Change un budget ou un statut, puis envoie tout d&apos;un coup.</p>
          </div>
          <button
            disabled={enCours || nbManuels === 0}
            onClick={() => setAConfirmer(changementsManuels())}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            Envoyer les changements ({nbManuels})
          </button>
        </div>
        <div className="space-y-4">
          {campagnes.map((c) => (
            <div key={c.id} className="rounded-xl ring-1 ring-slate-200">
              <LigneReglage
                niveau={0}
                nom={c.nom}
                stats={c.stats}
                reglages={reglages}
                budget={c.budgetCentimes}
                statut={c.statut}
                effectif={c.effectif}
                edition={editions[c.id]}
                onEdit={(ed) => editer(c.id, ed)}
                noteBudget={c.budgetCentimes ? undefined : 'budget par ensemble'}
              />
              {c.ensembles.map((e) => (
                <div key={e.id}>
                  <LigneReglage
                    niveau={1}
                    nom={e.nom}
                    stats={e.stats}
                    reglages={reglages}
                    budget={e.budgetCentimes}
                    statut={e.statut}
                    effectif={e.effectif}
                    edition={editions[e.id]}
                    onEdit={(ed) => editer(e.id, ed)}
                    noteBudget={e.budgetCentimes ? undefined : 'budget sur la campagne'}
                  />
                  {e.pubs.map((p) => (
                    <LigneReglage
                      key={p.id}
                      niveau={2}
                      nom={p.nom}
                      miniature={p.miniature}
                      stats={p.stats}
                      reglages={reglages}
                      budget={null}
                      statut={p.statut}
                      effectif={p.effectif}
                      edition={editions[p.id]}
                      onEdit={(ed) => editer(p.id, ed)}
                    />
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      {/* 3. Seuils */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-800">Réglages des conseils</h2>
        <form
          action={(fd) =>
            demarrer(async () => {
              setErreur(null);
              try {
                await enregistrerReglagesAction(fd);
                router.refresh();
              } catch (e) {
                setErreur(e instanceof Error ? e.message : String(e));
              }
            })
          }
          className="flex flex-wrap items-end gap-3 text-sm"
        >
          <Champ nom="roas_bas" libelle="ROAS bas (rouge)" defaut={reglages.roas_bas} pas="0.1" />
          <Champ nom="roas_haut" libelle="ROAS haut (vert)" defaut={reglages.roas_haut} pas="0.1" />
          <Champ nom="pas_pct" libelle="Monter / baisser de (%)" defaut={reglages.pas_pct} pas="1" />
          <Champ nom="depense_min_pause" libelle="Pause après (€ sans vente, 30 j)" defaut={reglages.depense_min_pause} pas="1" />
          <button disabled={enCours} className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-700 disabled:opacity-50">
            Enregistrer
          </button>
        </form>
      </section>

      {/* 4. Historique */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-800">Historique des changements</h2>
        {historique.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-400">Aucun changement fait depuis le Hub pour l&apos;instant.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-2 py-2">Quand</th>
                  <th className="px-2 py-2">Quoi</th>
                  <th className="px-2 py-2">Changement</th>
                  <th className="px-2 py-2">Pourquoi</th>
                  <th className="px-2 py-2">Qui</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {historique.map((h) => (
                  <tr key={h.id} className={`border-t border-slate-100 ${h.annule_le ? 'text-slate-400 line-through' : 'text-slate-700'}`}>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">
                      {new Date(h.fait_le).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-2 py-2">{h.objet_nom}</td>
                    <td className="whitespace-nowrap px-2 py-2">
                      {valeurTexte(h.champ, h.avant)} → {valeurTexte(h.champ, h.apres)}
                    </td>
                    <td className="px-2 py-2 text-xs text-slate-500">{h.raison}</td>
                    <td className="px-2 py-2 text-xs">{h.profiles?.nom_complet ?? 'Claude'}</td>
                    <td className="px-2 py-2 text-right">
                      {!h.annule_le && h.avant != null && (
                        <button disabled={enCours} onClick={() => annuler(h.id)} className="text-xs font-semibold text-indigo-600 hover:underline disabled:opacity-50">
                          Annuler
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Champ({ nom, libelle, defaut, pas }: { nom: string; libelle: string; defaut: number; pas: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-500">{libelle}</span>
      <input name={nom} type="number" step={pas} defaultValue={defaut} className="w-40 rounded-lg border border-slate-200 px-3 py-1.5" />
    </label>
  );
}

function LigneReglage(props: {
  niveau: 0 | 1 | 2;
  nom: string;
  miniature?: string | null;
  stats: Stats;
  reglages: Reglages;
  budget: number | null;
  statut: string;
  effectif: string;
  edition?: Edition;
  onEdit: (ed: Edition) => void;
  noteBudget?: string;
}) {
  const { niveau, nom, miniature, stats, reglages, budget, statut, effectif, edition, onEdit, noteBudget } = props;
  const statutVoulu = edition?.statut ?? statut;
  const modifie = (edition?.statut && edition.statut !== statut) || (edition?.budget !== undefined && budget != null && Math.round(Number(edition.budget.replace(',', '.')) * 100) !== budget);
  const retrait = niveau === 0 ? 'pl-3' : niveau === 1 ? 'pl-8' : 'pl-14';
  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 py-2 pr-3 first:border-t-0 ${retrait} ${niveau === 0 ? 'bg-slate-50 font-semibold' : ''} ${modifie ? 'bg-indigo-50' : ''}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Pastille couleur={pastille(stats, reglages)} />
        {niveau === 2 &&
          (miniature ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={miniature} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
          ) : (
            <span className="h-8 w-8 shrink-0 rounded bg-slate-100" />
          ))}
        <span className={`truncate ${niveau === 2 ? 'text-xs' : 'text-sm'}`}>{nom}</span>
        {effectif !== 'ACTIVE' && effectif !== statut && <StatutBadge effectif={effectif} />}
      </div>
      <div className="flex items-center gap-3 text-xs tabular-nums text-slate-500">
        <span className="w-16 text-right">{eur(stats.depense)}</span>
        <span className="w-14 text-right">{nombre(stats.achats, 0)} ach.</span>
        <span className="w-14 text-right font-semibold text-slate-700">{stats.depense > 0 ? `× ${nombre(roas(stats))}` : '—'}</span>
      </div>
      <div className="flex w-32 items-center justify-end gap-1">
        {budget != null ? (
          <>
            <input
              type="number"
              min="1"
              step="1"
              value={edition?.budget ?? String(budget / 100)}
              onChange={(e) => onEdit({ budget: e.target.value })}
              className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-right text-sm font-normal"
            />
            <span className="text-xs font-normal text-slate-400">€/j</span>
          </>
        ) : (
          <span className="text-xs font-normal text-slate-400">{noteBudget ?? ''}</span>
        )}
      </div>
      <button
        type="button"
        onClick={() => onEdit({ statut: statutVoulu === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' })}
        className={`w-24 rounded-full px-3 py-1 text-xs font-semibold ${statutVoulu === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}
      >
        {statutVoulu === 'ACTIVE' ? '● Active' : '⏸ En pause'}
      </button>
    </div>
  );
}
