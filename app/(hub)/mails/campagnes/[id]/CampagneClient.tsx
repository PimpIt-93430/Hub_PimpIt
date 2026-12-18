'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { CHOIX_CIBLE, type Cible } from '@/lib/mails-cibles';

import { annulerCampagneAction, compterCibleAction, enregistrerCampagneAction, envoyerTestAction, lancerCampagneAction, supprimerCampagneAction } from '../../actions';
import { EditeurMail, type EditeurRef } from '../../EditeurMail';
import { STATUTS } from '../statuts';

type Campagne = {
  id: string;
  nom: string;
  sujet: string;
  html: string;
  cible: Cible;
  statut: string;
  nb_cibles: number | null;
  programmee_pour: string | null;
  lancee_le: string | null;
  brevo_stats: { envoyes?: number; recus?: number; ouvertures?: number; clics?: number; desinscriptions?: number } | null;
};
type Chiffres = { planifies: number; envoyes: number; simules: number; annules: number; erreurs: number };

const date = (s: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' }) : '—');

export function CampagneClient({ campagne: c, chiffres, envoiActif }: { campagne: Campagne; chiffres: Chiffres; envoiActif: boolean }) {
  const router = useRouter();
  const brouillon = c.statut === 'brouillon';
  const [nom, setNom] = useState(c.nom);
  const [sujet, setSujet] = useState(c.sujet);
  const [cible, setCible] = useState<Cible>({ achat: 'tous', pays: 'tous', source: 'tous', ...c.cible });
  const [nb, setNb] = useState<number | null>(null);
  const [adresse, setAdresse] = useState('');
  const [quand, setQuand] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [confirmer, setConfirmer] = useState(false);
  const [enCours, demarrer] = useTransition();
  const editeur = useRef<EditeurRef>(null);

  useEffect(() => {
    if (!brouillon) return;
    let fini = false;
    compterCibleAction(cible).then((n) => !fini && setNb(n), () => !fini && setNb(null));
    return () => {
      fini = true;
    };
  }, [cible, brouillon]);

  const html = () => editeur.current?.lire() ?? c.html;
  const agir = (f: () => Promise<string | void>) =>
    demarrer(async () => {
      try {
        setMessage((await f()) || '✅ Enregistré');
        router.refresh();
      } catch (e) {
        setMessage(`❌ ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  const enregistrer = () => enregistrerCampagneAction(c.id, { nom, sujet, html: html(), cible });

  const [lib, coul] = STATUTS[c.statut] ?? [c.statut, ''];
  const s = c.brevo_stats;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {brouillon ? (
          <input value={nom} onChange={(e) => setNom(e.target.value)} className="min-w-72 rounded-lg border border-slate-300 px-3 py-2 text-lg font-semibold" />
        ) : (
          <h2 className="text-lg font-semibold text-slate-800">{c.nom}</h2>
        )}
        <span className={`rounded-full px-2 py-0.5 text-xs ${coul}`}>{lib}</span>
      </div>
      {message && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm">{message}</p>}

      {!brouillon && (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {(s
            ? [
                ['Envoyés (Brevo)', s.envoyes],
                ['Reçus', s.recus],
                ['Ouvertures', s.ouvertures != null && s.envoyes ? `${s.ouvertures.toLocaleString('fr-FR')} (${Math.round((s.ouvertures / s.envoyes) * 100)} %)` : '—'],
                ['Clics', s.clics],
                ['Désinscriptions', s.desinscriptions],
              ]
            : [
                ['Destinataires', c.nb_cibles],
                ['À envoyer', chiffres.planifies],
                [envoiActif ? 'Envoyés' : 'Simulés', envoiActif ? chiffres.envoyes : chiffres.simules],
                ['Annulés', chiffres.annules],
                ['Erreurs', chiffres.erreurs],
              ]
          ).map(([t, v]) => (
            <div key={String(t)} className="rounded-2xl border border-slate-200 bg-white p-3">
              <p className="text-xs font-semibold uppercase text-slate-400">{t}</p>
              <p className="text-xl font-bold tabular-nums">{typeof v === 'number' ? v.toLocaleString('fr-FR') : (v ?? '—')}</p>
            </div>
          ))}
          <p className="col-span-full text-xs text-slate-500">
            {s ? `Envoyée par Brevo le ${date(c.lancee_le)}.` : `Lancée le ${date(c.lancee_le)} · départ prévu ${date(c.programmee_pour)}.`}
          </p>
        </section>
      )}

      {brouillon && (
        <section className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
          {(Object.keys(CHOIX_CIBLE) as (keyof typeof CHOIX_CIBLE)[]).map((k) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase text-slate-400">{k === 'achat' ? 'Achats' : k === 'pays' ? 'Pays' : 'Origine'}</span>
              <select
                value={cible[k] ?? 'tous'}
                onChange={(e) => setCible({ ...cible, [k]: e.target.value })}
                className="rounded-lg border border-slate-300 px-3 py-2"
              >
                {CHOIX_CIBLE[k].map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <p className="ml-auto text-right">
            <span className="block text-2xl font-bold tabular-nums">{nb == null ? '…' : nb.toLocaleString('fr-FR')}</span>
            <span className="text-xs text-slate-500">destinataires autorisés</span>
          </p>
        </section>
      )}

      <label className="text-sm">
        <span className="text-xs font-semibold uppercase text-slate-400">Objet</span>
        <input
          value={sujet}
          disabled={!brouillon}
          onChange={(e) => setSujet(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-50"
        />
      </label>
      {brouillon && <p className="text-xs text-slate-500">Clique dans le mail pour changer les textes. {'{{prenom}}'} est remplacé par le prénom de chaque contact.</p>}
      <EditeurMail ref={editeur} html={c.html} modifiable={brouillon} />

      <div className="flex flex-wrap items-center gap-2">
        {brouillon && (
          <>
            <button disabled={enCours} onClick={() => agir(enregistrer)} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              Enregistrer
            </button>
            <button
              disabled={enCours}
              onClick={() =>
                agir(async () => {
                  await supprimerCampagneAction(c.id);
                  router.push('/mails/campagnes');
                })
              }
              className="rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50"
            >
              Supprimer
            </button>
          </>
        )}
        <input value={adresse} onChange={(e) => setAdresse(e.target.value)} placeholder="ton adresse pour un essai" className="ml-auto w-64 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <button
          disabled={enCours || !adresse}
          onClick={() => agir(() => envoyerTestAction(adresse, { sujet, html: html() }))}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          M’envoyer un essai
        </button>
        {(c.statut === 'programmee' || c.statut === 'en_cours') && chiffres.planifies > 0 && (
          <button disabled={enCours} onClick={() => agir(() => annulerCampagneAction(c.id).then(() => 'Campagne arrêtée'))} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">
            Arrêter l’envoi
          </button>
        )}
      </div>

      {brouillon && (
        <section className="rounded-2xl border border-pink-200 bg-pink-50 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Envoyer</span>
            <input type="datetime-local" value={quand} onChange={(e) => setQuand(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" />
            <span className="text-xs text-slate-500">{quand ? '' : 'vide = tout de suite'}</span>
            {!confirmer ? (
              <button disabled={enCours || !nb} onClick={() => setConfirmer(true)} className="ml-auto rounded-lg bg-pink-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
                {quand ? 'Programmer' : 'Envoyer'} à {nb?.toLocaleString('fr-FR') ?? '…'} personnes
              </button>
            ) : (
              <span className="ml-auto flex items-center gap-2">
                <span className="font-semibold">Sûr ? {envoiActif ? '' : '(simulation : rien ne partira)'}</span>
                <button
                  disabled={enCours}
                  onClick={() =>
                    agir(async () => {
                      await enregistrer();
                      const n = await lancerCampagneAction(c.id, quand ? new Date(quand).toISOString() : null);
                      setConfirmer(false);
                      return `✅ ${n.toLocaleString('fr-FR')} mails mis en file`;
                    })
                  }
                  className="rounded-lg bg-pink-600 px-4 py-2 font-semibold text-white"
                >
                  Oui, lancer
                </button>
                <button onClick={() => setConfirmer(false)} className="rounded-lg px-3 py-2 text-slate-600">
                  Non
                </button>
              </span>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Les mails partent par paquets (toutes les 15 min, dans la limite du plafond du jour). Les désinscrits et les contacts bloqués chez Brevo ne reçoivent rien.
          </p>
        </section>
      )}
    </div>
  );
}
