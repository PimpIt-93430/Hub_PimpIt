'use client';

import { useState, useTransition } from 'react';

import { traiterFileAction } from './actions';

type Reglages = {
  actifs: boolean;
  fournisseur: string;
  plafond: number;
  expediteur: string | null;
  code: string | null;
  clesSes: boolean;
  cleResend: boolean;
};
type Chiffres = Record<'inscrits' | 'desinscrits' | 'planifies' | 'simules' | 'envoyes' | 'erreurs', number>;
type Abonne = { email: string; prenom: string | null; source: string | null; pays: string | null; cree_le: string; desinscrit_le: string | null };
type Envoi = { id: string; email: string; modele: string; statut: string; planifie_pour: string; envoye_le: string | null; fournisseur: string | null; erreur: string | null };
type Apercu = { cle: string; libelle: string; quand: string; sujet: string; html: string };

const date = (s: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const COULEUR_STATUT: Record<string, string> = {
  planifie: 'bg-sky-100 text-sky-700',
  simule: 'bg-amber-100 text-amber-700',
  envoye: 'bg-emerald-100 text-emerald-700',
  annule: 'bg-slate-100 text-slate-500',
  erreur: 'bg-red-100 text-red-700',
};

export function MailsClient({ reglages: r, chiffres: c, derniers, file, apercus }: { reglages: Reglages; chiffres: Chiffres; derniers: Abonne[]; file: Envoi[]; apercus: Apercu[] }) {
  const [apercu, setApercu] = useState(apercus[0]?.cle);
  const [message, setMessage] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  const choisi = apercus.find((a) => a.cle === apercu);
  const cleOk = r.fournisseur === 'ses' ? r.clesSes : r.cleResend;

  const checklist: [boolean, string][] = [
    [!!r.expediteur, `Expéditeur (MAILS_EXPEDITEUR)${r.expediteur ? ' : ' + r.expediteur : ''}`],
    [cleOk, r.fournisseur === 'ses' ? 'Clés Amazon SES (AWS_SES_ACCESS_KEY_ID / AWS_SES_SECRET_ACCESS_KEY)' : 'Clé Resend (RESEND_API_KEY)'],
    [!!r.code, `Code promo de bienvenue (MAILS_CODE_BIENVENUE)${r.code ? ' : ' + r.code : ''}`],
    [r.actifs, 'Envoi activé (MAILS_ACTIFS=true) — à faire en dernier'],
  ];

  return (
    <div className="flex flex-col gap-6">
      <section className={`rounded-2xl border p-4 text-sm ${r.actifs ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
        <p className="font-semibold">
          {r.actifs
            ? `✅ Envoi ACTIVÉ via ${r.fournisseur === 'ses' ? 'Amazon SES' : 'Resend'} · ${r.plafond} mails max par jour`
            : '⏸️ Envoi COUPÉ : les mails sont seulement simulés (enregistrés, rien ne part).'}
        </p>
        <ul className="mt-2 space-y-0.5 text-xs">
          {checklist.map(([ok, t]) => (
            <li key={t}>
              {ok ? '✅' : '⬜'} {t}
            </li>
          ))}
        </ul>
      </section>

      <section className="grid grid-cols-3 gap-3 lg:grid-cols-6">
        {(
          [
            ['Inscrits', c.inscrits],
            ['Désinscrits', c.desinscrits],
            ['À envoyer', c.planifies],
            ['Simulés', c.simules],
            ['Envoyés', c.envoyes],
            ['Erreurs', c.erreurs],
          ] as const
        ).map(([t, v]) => (
          <div key={t} className="rounded-2xl border border-slate-200 bg-white p-3">
            <p className="text-xs font-semibold uppercase text-slate-400">{t}</p>
            <p className="text-2xl font-bold tabular-nums">{v.toLocaleString('fr-FR')}</p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-semibold text-slate-800">Aperçu des mails</h2>
          {apercus.map((a) => (
            <button
              key={a.cle}
              onClick={() => setApercu(a.cle)}
              className={`rounded-lg px-2.5 py-1 text-xs ${apercu === a.cle ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              {a.libelle}
            </button>
          ))}
        </div>
        {choisi && (
          <>
            <p className="text-xs text-slate-500">
              Envoyé {choisi.quand} · Objet : <b>{choisi.sujet}</b>
            </p>
            <iframe title="aperçu" srcDoc={choisi.html} className="mt-2 h-[520px] w-full rounded-xl border border-slate-200" />
          </>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="font-semibold text-slate-800">File d&apos;envoi</h2>
            <button
              disabled={enCours}
              onClick={() =>
                demarrer(async () => {
                  try {
                    const b = await traiterFileAction();
                    setMessage(
                      b.plafondAtteint
                        ? 'Plafond du jour atteint.'
                        : `${b.envoyes} envoyés · ${b.simules} simulés · ${b.annules} annulés · ${b.erreurs} erreurs`,
                    );
                  } catch (e) {
                    setMessage(`❌ ${e instanceof Error ? e.message : String(e)}`);
                  }
                })
              }
              className="ml-auto rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              Traiter la file maintenant
            </button>
          </div>
          {message && <p className="mb-2 rounded-lg bg-slate-50 px-2 py-1.5 text-xs">{message}</p>}
          <table className="w-full text-xs">
            <tbody>
              {file.map((e) => (
                <tr key={e.id} className="border-t border-slate-100">
                  <td className="py-1.5">{e.email}</td>
                  <td>{e.modele}</td>
                  <td>
                    <span className={`rounded-full px-2 py-0.5 ${COULEUR_STATUT[e.statut] ?? ''}`}>{e.statut}</span>
                  </td>
                  <td className="text-right text-slate-400" title={e.erreur ?? ''}>
                    {date(e.envoye_le ?? e.planifie_pour)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!file.length && <p className="text-xs text-slate-400">Vide.</p>}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-semibold text-slate-800">Derniers inscrits</h2>
          <table className="w-full text-xs">
            <tbody>
              {derniers.map((a) => (
                <tr key={a.email} className="border-t border-slate-100">
                  <td className="py-1.5">
                    {a.email}
                    {a.prenom && <span className="ml-1 text-slate-400">{a.prenom}</span>}
                  </td>
                  <td className="text-slate-500">{a.source ?? ''}</td>
                  <td className="text-right text-slate-400">{a.desinscrit_le ? 'désinscrit' : date(a.cree_le)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!derniers.length && <p className="text-xs text-slate-400">Personne pour l&apos;instant : le pop-up n&apos;est pas encore sur le site.</p>}
        </section>
      </div>
    </div>
  );
}
