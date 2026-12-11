'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import type { ResultatTest } from '@/lib/tiktok-affilie';
import { chercherCreateursAction, preparerInvitationsAction, testerApiAction } from './actions';

type Createur = {
  createur_id: string;
  region: string;
  pseudo: string | null;
  nom: string | null;
  abonnes: number | null;
  gmv: number | null;
  ventes_unites: number | null;
  vues_moyennes: number | null;
  avatar: string | null;
  score: number | null;
};

const n = (v: number | null) => (v === null ? '—' : Math.round(v).toLocaleString('fr-FR'));

export function CreateursClient({ createurs, regions }: { createurs: Createur[]; regions: string[] }) {
  const router = useRouter();
  const [region, setRegion] = useState(regions.includes('FR') ? 'FR' : (regions[0] ?? 'FR'));
  const [motCle, setMotCle] = useState("pins crocs");
  const [abonnesMin, setAbonnesMin] = useState('5000');
  const [abonnesMax, setAbonnesMax] = useState('500000');
  const [message, setMessage] = useState<string | null>(null);
  const [tests, setTests] = useState<ResultatTest[] | null>(null);
  const [enCours, demarrer] = useTransition();

  const agir = (f: () => Promise<string>) =>
    demarrer(async () => {
      setMessage(null);
      try {
        setMessage(await f());
        router.refresh();
      } catch (e) {
        setMessage(`❌ ${e instanceof Error ? e.message : String(e)}`);
      }
    });

  const visibles = createurs.filter((c) => c.region === region);

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-slate-500">Pays</span>
          <select value={region} onChange={(e) => setRegion(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5">
            {regions.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-slate-500">Mot-clé</span>
          <input value={motCle} onChange={(e) => setMotCle(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-slate-500">Abonnés min</span>
          <input value={abonnesMin} onChange={(e) => setAbonnesMin(e.target.value)} className="w-24 rounded-lg border border-slate-300 px-2 py-1.5" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-slate-500">Abonnés max</span>
          <input value={abonnesMax} onChange={(e) => setAbonnesMax(e.target.value)} className="w-28 rounded-lg border border-slate-300 px-2 py-1.5" />
        </label>
        <button
          disabled={enCours}
          onClick={() =>
            agir(async () => {
              const r = await chercherCreateursAction({
                region,
                motCle,
                abonnesMin: Number(abonnesMin) || undefined,
                abonnesMax: Number(abonnesMax) || undefined,
              });
              return `${r.nb} créateurs trouvés et enregistrés.`;
            })
          }
          className="rounded-lg bg-black px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          Chercher des créateurs
        </button>
        <button
          disabled={enCours || !visibles.length}
          onClick={() => agir(async () => `${await preparerInvitationsAction(region, 20)} invitations préparées dans « Assistant — À valider ».`)}
          className="rounded-lg bg-pink-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          Préparer 20 invitations
        </button>
        <button
          disabled={enCours}
          onClick={() =>
            demarrer(async () => {
              setTests(null);
              try {
                setTests(await testerApiAction(region));
              } catch (e) {
                setMessage(`❌ ${e instanceof Error ? e.message : String(e)}`);
              }
            })
          }
          className="ml-auto text-xs text-sky-600 underline disabled:opacity-50"
        >
          Tester l&apos;API Affiliate
        </button>
      </section>

      {message && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{message}</p>}

      {tests && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 text-xs">
          <h2 className="mb-2 text-sm font-semibold text-slate-800">Réponse de TikTok pour chaque accès</h2>
          {tests.map((t) => (
            <div key={t.nom} className="border-t border-slate-100 py-1.5">
              <p className={t.ok ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>
                {t.ok ? '✅' : '❌'} {t.nom} <span className="font-normal text-slate-400">{t.chemin}</span>
              </p>
              <p className="break-all text-slate-500">{t.detail}</p>
            </div>
          ))}
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-800">
          Créateurs repérés ({region}) <span className="text-sm font-normal text-slate-400">{visibles.length}</span>
        </h2>
        {visibles.length === 0 ? (
          <p className="text-sm text-slate-500">Aucun pour l&apos;instant : lance une recherche.</p>
        ) : (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs uppercase text-slate-400">
              <tr>
                <th className="py-1.5">Créateur</th>
                <th className="text-right">Abonnés</th>
                <th className="text-right">Vues moy.</th>
                <th className="text-right">Ventes générées</th>
                <th className="text-right">Note</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((c) => (
                <tr key={c.createur_id} className="border-t border-slate-100">
                  <td className="py-1.5">
                    <span className="font-medium">{c.pseudo ? `@${c.pseudo}` : c.createur_id}</span>
                    {c.nom && <span className="ml-1 text-xs text-slate-400">{c.nom}</span>}
                  </td>
                  <td className="text-right">{n(c.abonnes)}</td>
                  <td className="text-right">{n(c.vues_moyennes)}</td>
                  <td className="text-right">{c.gmv === null ? '—' : `${n(c.gmv)} €`}</td>
                  <td className="text-right text-slate-500">{c.score ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
