'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';

import { enregistrerModeleAction, envoyerTestAction } from '../actions';
import { EditeurMail, type EditeurRef } from '../EditeurMail';

type Modele = { cle: string; libelle: string; quand: string | null; sujet: string; html: string; actif: boolean; brevo_id: number | null; maj_le: string };
type Chiffres = { cle: string; planifies: number; envoyes: number; simules: number; annules: number };

export function ModelesClient({ modeles, chiffres }: { modeles: Modele[]; chiffres: Chiffres[] }) {
  const router = useRouter();
  const [choisi, setChoisi] = useState(modeles.find((m) => m.html)?.cle ?? modeles[0].cle);
  const [sujet, setSujet] = useState('');
  const [adresse, setAdresse] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  const editeur = useRef<EditeurRef>(null);
  const m = modeles.find((x) => x.cle === choisi)!;

  const agir = (f: () => Promise<string | void>) =>
    demarrer(async () => {
      try {
        const r = await f();
        setMessage(r || '✅ Enregistré');
        router.refresh();
      } catch (e) {
        setMessage(`❌ ${e instanceof Error ? e.message : String(e)}`);
      }
    });

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <div className="flex flex-col gap-2">
        {modeles.map((x) => {
          const c = chiffres.find((y) => y.cle === x.cle);
          return (
            <button
              key={x.cle}
              onClick={() => {
                setChoisi(x.cle);
                setSujet(x.sujet);
                setMessage(null);
              }}
              className={`rounded-2xl border p-3 text-left text-sm ${choisi === x.cle ? 'border-pink-400 bg-pink-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-800">{x.libelle}</span>
                <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${x.actif ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  {x.actif ? 'Allumé' : 'Éteint'}
                </span>
              </div>
              <p className="text-xs text-slate-500">{x.quand}</p>
              {c && (c.envoyes || c.simules || c.planifies) ? (
                <p className="mt-1 text-xs text-slate-400">
                  {c.envoyes} envoyés · {c.simules} simulés · {c.planifies} à venir · {c.annules} annulés
                </p>
              ) : null}
            </button>
          );
        })}
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold text-slate-800">{m.libelle}</h2>
          {m.brevo_id && <span className="text-xs text-slate-400">copié de Brevo (modèle {m.brevo_id})</span>}
          <button
            disabled={enCours}
            onClick={() => agir(() => enregistrerModeleAction(m.cle, { actif: !m.actif }).then(() => (m.actif ? 'Mail éteint' : 'Mail allumé ✅')))}
            className={`ml-auto rounded-lg px-3 py-1.5 text-sm font-semibold ${m.actif ? 'border border-slate-300 text-slate-700' : 'bg-emerald-600 text-white'}`}
          >
            {m.actif ? 'Éteindre' : 'Allumer'}
          </button>
        </div>
        {message && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm">{message}</p>}
        {m.html ? (
          <>
            <label className="text-sm">
              <span className="text-xs font-semibold uppercase text-slate-400">Objet</span>
              <input
                key={m.cle}
                defaultValue={m.sujet}
                onChange={(e) => setSujet(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <p className="text-xs text-slate-500">
              Clique dans le mail pour changer un texte. Les repères entre accolades sont remplis à l’envoi : {'{{prenom}}'}, les articles du panier, le
              lien de désinscription.
            </p>
            <EditeurMail key={m.cle} ref={editeur} html={m.html} />
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={enCours}
                onClick={() => agir(() => enregistrerModeleAction(m.cle, { sujet: sujet || m.sujet, html: editeur.current?.lire() ?? m.html }))}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Enregistrer
              </button>
              <input
                value={adresse}
                onChange={(e) => setAdresse(e.target.value)}
                placeholder="ton adresse pour un essai"
                className="ml-auto w-64 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                disabled={enCours || !adresse}
                onClick={() => agir(() => envoyerTestAction(adresse, { sujet: sujet || m.sujet, html: editeur.current?.lire() ?? m.html }))}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
              >
                M’envoyer un essai
              </button>
            </div>
          </>
        ) : (
          <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
            Mail écrit dans le code du Hub (aperçu dans la Vue d’ensemble). Brevo n’avait pas ce mail : il est éteint pour faire pareil au lancement.
          </p>
        )}
      </section>
    </div>
  );
}
