'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { etapeImportAction, type AnalyseTikTok, type EtatImport } from './actions';

type Etat = {
  clesPresentes: boolean;
  connecte: boolean;
  vendeur: string | null;
  region: string | null;
  expireLe: string | null;
  boutiques: { shop_id: string; nom: string | null; region: string | null; code: string | null }[];
};

const eur = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const pct = (n: number) => `${(n * 100).toFixed(1)} %`;

function Tuile({ titre, valeur, detail, ton = 'slate' }: { titre: string; valeur: string; detail?: string; ton?: string }) {
  const couleurs: Record<string, string> = {
    slate: 'text-slate-900',
    vert: 'text-emerald-700',
    rouge: 'text-red-600',
  };
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{titre}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${couleurs[ton]}`}>{valeur}</p>
      {detail && <p className="mt-0.5 text-xs text-slate-500">{detail}</p>}
    </div>
  );
}

export function AnalyseTikTokClient({ etat, analyse }: { etat: Etat; analyse: AnalyseTikTok | null }) {
  const router = useRouter();
  const [journal, setJournal] = useState<string[]>([]);
  const [enCours, setEnCours] = useState(false);

  async function importer() {
    setEnCours(true);
    setJournal(['Démarrage de l’import…']);
    let e: EtatImport | null = null;
    try {
      for (let i = 0; i < 500; i++) {
        // Une étape qui échoue (réseau, TikTok qui répond mal) est retentée 3 fois avant d'abandonner :
        // un seul raté ne doit plus arrêter tout l'import.
        let r: { termine: boolean; etat: EtatImport; message: string } | null = null;
        for (let essai = 1; !r; essai++) {
          try {
            r = await etapeImportAction(e);
          } catch (err) {
            if (essai >= 3) throw err;
            setJournal((j) => [...j.slice(-12), `⚠️ Erreur, nouvel essai (${essai}/3)…`]);
            await new Promise((ok) => setTimeout(ok, 3000 * essai));
          }
        }
        setJournal((j) => [...j.slice(-12), r.message]);
        if (r.termine) break;
        e = r.etat;
      }
      router.refresh();
    } catch (err) {
      setJournal((j) => [...j, `❌ ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setEnCours(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Connexion */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-2 font-semibold text-slate-800">Connexion API</h2>
        {!etat.clesPresentes ? (
          <p className="text-sm text-red-600">Clés TIKTOK_APP_KEY / TIKTOK_APP_SECRET absentes de l&apos;environnement.</p>
        ) : !etat.connecte ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-slate-600">Clés présentes. Il reste à autoriser l&apos;accès à la boutique.</p>
            <a href="/api/tiktok/autoriser" className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white">
              Autoriser TikTok Shop
            </a>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-700">Connecté</span>
            <span className="text-slate-600">
              {etat.vendeur ?? 'Vendeur'} · {etat.boutiques.map((b) => `${b.nom ?? b.shop_id} (${b.region})`).join(', ') || 'aucune boutique'}
            </span>
            {etat.expireLe && (
              <span className="text-xs text-slate-400">
                autorisation valable jusqu&apos;au {new Date(etat.expireLe).toLocaleDateString('fr-FR')}
              </span>
            )}
            <button
              onClick={importer}
              disabled={enCours}
              className="ml-auto rounded-lg bg-pink-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
            >
              {enCours ? 'Import en cours…' : analyse ? 'Mettre à jour l’historique' : 'Importer l’historique (2 ans)'}
            </button>
          </div>
        )}
        {journal.length > 0 && (
          <pre className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{journal.join('\n')}</pre>
        )}
      </section>

      {!analyse ? (
        <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
          Aucune donnée importée pour l&apos;instant. Autorise TikTok Shop puis lance l&apos;import.
        </p>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tuile
              titre="Chiffre d'affaires"
              valeur={eur(analyse.totaux.ca)}
              detail={`${analyse.nbCommandes} commandes · panier ${eur(analyse.totaux.panierMoyen)}`}
            />
            <Tuile titre="Versé par TikTok" valeur={eur(analyse.totaux.verse)} ton="vert" detail="relevés financiers" />
            <Tuile
              titre="Commissions & frais"
              valeur={eur(analyse.totaux.frais)}
              ton="rouge"
              detail={analyse.totaux.ca ? `${pct(Math.abs(analyse.totaux.frais) / analyse.totaux.ca)} du CA` : undefined}
            />
            <Tuile
              titre="Expédition facturée"
              valeur={eur(analyse.totaux.expedition)}
              ton="rouge"
              detail={`annulations : ${pct(analyse.totaux.tauxAnnulation)}`}
            />
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 font-semibold text-slate-800">Par mois</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead className="text-left text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5">Mois</th>
                    <th className="text-right">Commandes</th>
                    <th className="text-right">Annulées</th>
                    <th className="text-right">CA</th>
                    <th className="text-right">Frais TikTok</th>
                    <th className="text-right">Expédition</th>
                    <th className="text-right">Versé</th>
                  </tr>
                </thead>
                <tbody>
                  {analyse.parMois.map((m) => (
                    <tr key={m.mois} className="border-t border-slate-100">
                      <td className="py-1.5 font-medium">{m.mois}</td>
                      <td className="text-right">{m.commandes}</td>
                      <td className="text-right text-slate-500">{m.annulees}</td>
                      <td className="text-right">{eur(m.ca)}</td>
                      <td className="text-right text-red-600">{eur(m.frais)}</td>
                      <td className="text-right text-red-600">{eur(m.expedition)}</td>
                      <td className="text-right font-semibold text-emerald-700">{eur(m.verse)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-2">
              <h2 className="mb-3 font-semibold text-slate-800">Produits (par CA)</h2>
              <table className="w-full text-sm tabular-nums">
                <thead className="text-left text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-1.5">Produit</th>
                    <th className="text-right">Qté</th>
                    <th className="text-right">Commandes</th>
                    <th className="text-right">CA</th>
                  </tr>
                </thead>
                <tbody>
                  {analyse.produits.slice(0, 40).map((p) => (
                    <tr key={p.titre} className="border-t border-slate-100">
                      <td className="py-1.5">
                        {p.titre}
                        {p.sku && <span className="ml-1 text-xs text-slate-400">{p.sku}</span>}
                      </td>
                      <td className="text-right">{p.quantite}</td>
                      <td className="text-right">{p.commandes}</td>
                      <td className="text-right font-semibold">{eur(p.ca)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 font-semibold text-slate-800">Par pays</h2>
              <table className="w-full text-sm tabular-nums">
                <tbody>
                  {analyse.parPays.map((p) => (
                    <tr key={p.pays} className="border-t border-slate-100">
                      <td className="py-1.5 font-medium">{p.pays}</td>
                      <td className="text-right">{p.commandes} cmd</td>
                      <td className="text-right font-semibold">{eur(p.ca)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
