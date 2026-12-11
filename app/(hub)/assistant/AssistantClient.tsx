'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';

import { TYPES_TACHES, type TacheAgent } from '@/lib/agent-types';
import { deciderPlusieursAction, deciderTacheAction } from './actions';

type Onglet = { cle: string; libelle: string; nb: number };

/** Liste des propositions de l'assistant. Pour un message (invitation, mail), le texte est
 * modifiable avant de valider : on édite `contenu.message`. */
export function AssistantClient({ taches, onglets, ongletActif }: { taches: TacheAgent[]; onglets: Onglet[]; ongletActif: string }) {
  const [choisis, setChoisis] = useState<Set<string>>(new Set());
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  const [erreur, setErreur] = useState<string | null>(null);
  const types = [...new Set(taches.map((t) => t.type))];
  const [filtre, setFiltre] = useState<string>('tous');
  const visibles = taches.filter((t) => filtre === 'tous' || t.type === filtre);

  const agir = (f: () => Promise<void>) =>
    demarrer(async () => {
      setErreur(null);
      try {
        await f();
        setChoisis(new Set());
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2">
        {onglets.map((o) => (
          <Link
            key={o.cle}
            href={`/assistant?onglet=${o.cle}`}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
              o.cle === ongletActif ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'
            }`}
          >
            {o.libelle} <span className="opacity-60">{o.nb}</span>
          </Link>
        ))}
      </nav>

      {types.length > 1 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {['tous', ...types].map((t) => (
            <button
              key={t}
              onClick={() => setFiltre(t)}
              className={`rounded-lg px-2.5 py-1 ${filtre === t ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              {t === 'tous' ? 'Tout' : `${TYPES_TACHES[t]?.icone ?? '•'} ${TYPES_TACHES[t]?.libelle ?? t}`}
            </button>
          ))}
        </div>
      )}

      {erreur && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">❌ {erreur}</p>}

      {ongletActif === 'a_valider' && visibles.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={choisis.size === visibles.length}
              onChange={(e) => setChoisis(e.target.checked ? new Set(visibles.map((t) => t.id)) : new Set())}
            />
            Tout sélectionner
          </label>
          <span className="text-slate-400">{choisis.size} sélectionnée(s)</span>
          <button
            disabled={!choisis.size || enCours}
            onClick={() => agir(() => deciderPlusieursAction([...choisis], 'valide'))}
            className="ml-auto rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
          >
            Valider la sélection
          </button>
          <button
            disabled={!choisis.size || enCours}
            onClick={() => agir(() => deciderPlusieursAction([...choisis], 'refuse'))}
            className="rounded-lg bg-white px-3 py-1.5 font-semibold text-slate-600 ring-1 ring-slate-200 disabled:opacity-40"
          >
            Refuser
          </button>
        </div>
      )}

      {visibles.length === 0 ? (
        <p className="rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500">
          Rien ici pour l&apos;instant. Les propositions de l&apos;assistant (créateurs TikTok, mails…) arriveront ici.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visibles.map((t) => (
            <Carte
              key={t.id}
              tache={t}
              ouverte={ouverte === t.id}
              basculer={() => setOuverte(ouverte === t.id ? null : t.id)}
              choisie={choisis.has(t.id)}
              choisir={(v) => {
                const n = new Set(choisis);
                if (v) n.add(t.id);
                else n.delete(t.id);
                setChoisis(n);
              }}
              enCours={enCours}
              decider={(d, modifs) => agir(() => deciderTacheAction(t.id, d, modifs))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Carte({
  tache: t,
  ouverte,
  basculer,
  choisie,
  choisir,
  enCours,
  decider,
}: {
  tache: TacheAgent;
  ouverte: boolean;
  basculer: () => void;
  choisie: boolean;
  choisir: (v: boolean) => void;
  enCours: boolean;
  decider: (d: 'valide' | 'refuse' | 'a_valider', modifs?: { contenu?: Record<string, unknown>; note?: string }) => void;
}) {
  const message = typeof t.contenu.message === 'string' ? t.contenu.message : null;
  const [texte, setTexte] = useState(message ?? '');
  const [note, setNote] = useState(t.note ?? '');
  const type = TYPES_TACHES[t.type];
  const details = Object.entries(t.contenu).filter(([k, v]) => k !== 'message' && v !== null && typeof v !== 'object');

  return (
    <li className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-start gap-3 p-3">
        {t.statut === 'a_valider' && (
          <input type="checkbox" className="mt-1.5" checked={choisie} onChange={(e) => choisir(e.target.checked)} />
        )}
        <button onClick={basculer} className="flex-1 text-left">
          <p className="font-semibold text-slate-800">
            <span className="mr-1">{type?.icone ?? '•'}</span>
            {t.titre}
          </p>
          <p className="text-xs text-slate-500">
            {type?.libelle ?? t.type} · {new Date(t.cree_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
            {t.resume ? ` · ${t.resume}` : ''}
          </p>
        </button>
        {t.statut === 'a_valider' ? (
          <div className="flex shrink-0 gap-1.5">
            <button
              disabled={enCours}
              onClick={() => decider('valide', message !== null ? { contenu: { ...t.contenu, message: texte }, note } : { note })}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
            >
              Valider
            </button>
            <button
              disabled={enCours}
              onClick={() => decider('refuse', { note })}
              className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-500 ring-1 ring-slate-200 disabled:opacity-40"
            >
              Refuser
            </button>
          </div>
        ) : (
          <button
            disabled={enCours}
            onClick={() => decider('a_valider')}
            className="shrink-0 text-xs text-sky-600 underline disabled:opacity-40"
          >
            Remettre à valider
          </button>
        )}
      </div>
      {ouverte && (
        <div className="border-t border-slate-100 p-3 text-sm">
          {details.length > 0 && (
            <dl className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
              {details.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-slate-400">{k.replaceAll('_', ' ')}</dt>
                  <dd className="font-medium text-slate-700">{String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
          {message !== null && (
            <textarea
              value={texte}
              onChange={(e) => setTexte(e.target.value)}
              readOnly={t.statut !== 'a_valider'}
              rows={6}
              className="w-full rounded-lg border border-slate-300 p-2 text-sm"
            />
          )}
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ta remarque (facultatif)"
            className="mt-2 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
          />
        </div>
      )}
    </li>
  );
}
