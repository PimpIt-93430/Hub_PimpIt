'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { etapeImportAction, type AnalyseTikTok, type EtatImport, type LigneMois } from './actions';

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
        <Resultat analyse={analyse} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Résultat complet (demande du 2026-12-11 : « faut tout prendre en compte, GMV etc. »).
 * 1) ce que TikTok t'a versé, ligne par ligne depuis le GMV ; 2) ce que tu as payé à côté (pub par
 * carte relevée sur Qonto, envoi et pin's estimés) ; 3) ce qu'il te reste. Au total ou pour un mois.
 * ---------------------------------------------------------------------------------------------- */

type Hypotheses = {
  envoiParColis: number;
  coutParArticle: number;
  emballageParColis: number;
  lettreParColis: number;
  pochonParColis: number;
  coutCrocs: number;
  coutFourrure: number;
  tauxTva: number;
};
const HYPOTHESES_DEFAUT: Hypotheses = {
  envoiParColis: 1.8,
  coutParArticle: 0.15,
  emballageParColis: 0.13,
  lettreParColis: 0.1,
  pochonParColis: 0.05,
  coutCrocs: 20,
  coutFourrure: 2,
  tauxTva: 20,
};
const CLE_HYPOTHESES = 'tiktok-analyse-hypotheses-v4';

const eur2 = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 });
const nomMois = (m: string) => {
  const [a, mo] = m.split('-').map(Number);
  return new Date(a, mo - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
};

const CHAMPS: (keyof LigneMois)[] = [
  'commandes', 'annulees', 'articles', 'paye_clients', 'ventes_brutes', 'remboursements', 'reductions_vendeur',
  'port_client', 'port_tiktok', 'port_net', 'frais', 'commission', 'promo_smart', 'affilies', 'pub_gmv_max',
  'revenu', 'verse', 'pub_carte', 'pins_unite', 'packs', 'pins_packs', 'crocs', 'fourrures',
];

function somme(lignes: LigneMois[]): LigneMois {
  const s = { mois: 'total' } as Record<string, unknown>;
  for (const c of CHAMPS) s[c] = lignes.reduce((t, l) => t + (Number(l[c]) || 0), 0);
  return s as LigneMois;
}

function calcul(m: LigneMois, h: Hypotheses) {
  const valides = m.commandes - m.annulees;
  const envoi = valides * h.envoiParColis;
  const nb = (n: number) => n.toLocaleString('fr-FR');
  // Une ligne par coût de marchandise (demande du 2026-12-11 : « fais des lignes pour tout »). Les pin's
  // des packs sont comptés d'après le nom du pack (migration 0149).
  const lignesCouts = [
    { libelle: "Pin's vendus à l'unité", montant: m.pins_unite * h.coutParArticle, aide: `${nb(m.pins_unite)} × ${eur2(h.coutParArticle)}` },
    { libelle: "Pin's dans les packs", montant: m.pins_packs * h.coutParArticle, aide: `${nb(m.packs)} packs = ${nb(m.pins_packs)} pin's × ${eur2(h.coutParArticle)}` },
    { libelle: 'Paires de Crocs', montant: m.crocs * h.coutCrocs, aide: `${nb(m.crocs)} × ${eur2(h.coutCrocs)}` },
    { libelle: 'Fourrures', montant: m.fourrures * h.coutFourrure, aide: `${nb(m.fourrures)} × ${eur2(h.coutFourrure)}` },
    { libelle: 'Enveloppes', montant: valides * h.emballageParColis, aide: `${nb(valides)} colis × ${eur2(h.emballageParColis)}` },
    { libelle: 'Lettres', montant: valides * h.lettreParColis, aide: `${nb(valides)} colis × ${eur2(h.lettreParColis)}` },
    { libelle: 'Pochons', montant: valides * h.pochonParColis, aide: `${nb(valides)} colis × ${eur2(h.pochonParColis)}` },
  ];
  const produits = lignesCouts.reduce((t, l) => t + l.montant, 0);
  // Tout est ramené en HT (demandes du 2026-12-11). TikTok ne retient aucune TVA : celle comprise
  // dans ce que tu encaisses pour la vente (produits, port client, port et promos financés par TikTok)
  // est à reverser. La pub TikTok payée par carte est TTC : on garde son HT, sa TVA se récupère.
  // Envoi (1,80 € HT) et pin's sont saisis HT : leur TVA se récupère, elle ne coûte rien.
  const t = h.tauxTva / 100;
  const tvaVentes = ((m.revenu + m.port_client + m.port_tiktok) * t) / (1 + t);
  const pubHT = m.pub_carte / (1 + t);
  const tvaRecup = m.pub_carte - pubHT + (envoi + produits) * t;
  const aCote = pubHT + envoi + produits + tvaVentes;
  const reste = m.verse - aCote;
  return { valides, envoi, produits, lignesCouts, tvaVentes, tvaRecup, pubHT, aCote, reste };
}

function Ligne({ libelle, montant, aide, fort, ton }: { libelle: string; montant: number; aide?: string; fort?: boolean; ton?: 'vert' | 'rouge' }) {
  const couleur = ton === 'vert' ? 'text-emerald-700' : ton === 'rouge' || montant < 0 ? 'text-red-600' : 'text-slate-800';
  return (
    <div className={`flex items-baseline justify-between gap-4 py-1.5 ${fort ? 'border-t border-slate-200 pt-2.5 font-bold' : ''}`}>
      <div>
        <p className={fort ? 'text-slate-900' : 'text-slate-700'}>{libelle}</p>
        {aide && <p className="text-xs font-normal text-slate-400">{aide}</p>}
      </div>
      <p className={`shrink-0 tabular-nums ${couleur} ${fort ? 'text-lg' : ''}`}>
        {montant > 0 && !fort ? '+ ' : ''}
        {eur(montant)}
      </p>
    </div>
  );
}

function Resultat({ analyse }: { analyse: AnalyseTikTok }) {
  const [periode, setPeriode] = useState('tout');
  const [h, setH] = useState<Hypotheses>(HYPOTHESES_DEFAUT);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    try {
      const enregistre = JSON.parse(localStorage.getItem(CLE_HYPOTHESES) ?? 'null');
      if (enregistre) {
        setH({ ...HYPOTHESES_DEFAUT, ...enregistre });
        setVersion((v) => v + 1);
      }
    } catch {}
  }, []);
  const changer = (k: keyof Hypotheses, v: string) => {
    const n = { ...h, [k]: Number(v.replace(',', '.')) || 0 };
    setH(n);
    localStorage.setItem(CLE_HYPOTHESES, JSON.stringify(n));
  };

  const mois = analyse.parMois;
  const m = periode === 'tout' ? somme(mois) : (mois.find((x) => x.mois === periode) ?? somme([]));
  const { valides, envoi, lignesCouts, tvaVentes, tvaRecup, pubHT, aCote, reste } = calcul(m, h);

  const autresVentes = m.revenu - (m.ventes_brutes + m.remboursements + m.reductions_vendeur);
  const etiquettes = m.port_net - m.port_client - m.port_tiktok;
  const autresFrais = m.frais - (m.commission + m.promo_smart + m.affilies + m.pub_gmv_max);
  const autres = m.verse - m.revenu - m.frais - m.port_net;
  const parCmd = (n: number) => (valides ? n / valides : 0);
  const pctGmv = (n: number) => (m.ventes_brutes ? ` · ${pct(Math.abs(n) / m.ventes_brutes)} du GMV` : '');

  return (
    <>
      {/* Bandeau résultat */}
      <section className="flex flex-wrap items-end gap-6 rounded-2xl border border-slate-200 bg-white p-5">
        <div>
          <label className="text-xs font-semibold uppercase tracking-wide text-slate-400">Période</label>
          <select
            value={periode}
            onChange={(e) => setPeriode(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="tout">Tout l&apos;historique</option>
            {[...mois].reverse().map((x) => (
              <option key={x.mois} value={x.mois}>
                {nomMois(x.mois)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">GMV (ventes au prix affiché)</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{eur(m.ventes_brutes)}</p>
          <p className="text-xs text-slate-500">
            {valides.toLocaleString('fr-FR')} commandes · {m.articles.toLocaleString('fr-FR')} articles
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Versé par TikTok</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{eur(m.verse)}</p>
          <p className="text-xs text-slate-500">{eur2(parCmd(m.verse))} par commande</p>
        </div>
        <div className="ml-auto text-right">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Il te reste</p>
          <p className={`text-3xl font-black tabular-nums ${reste >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{eur(reste)}</p>
          <p className="text-xs text-slate-500">
            {eur2(parCmd(reste))} par commande
            {m.ventes_brutes ? ` · ${pct(reste / m.ventes_brutes)} du GMV` : ''}
          </p>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* 1. TikTok */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-800">1. Ce que TikTok t&apos;a versé</h2>
          <p className="mb-3 text-xs text-slate-400">D&apos;après les relevés de paiement TikTok, ligne par ligne.</p>
          <Ligne libelle="Ventes au prix affiché (GMV)" montant={m.ventes_brutes} aide="produits, avant réductions" />
          <Ligne libelle="Remboursements clients" montant={m.remboursements} aide={pctGmv(m.remboursements).slice(3)} />
          <Ligne libelle="Réductions payées par toi" montant={m.reductions_vendeur} aide="codes promo, promos vendeur" />
          {Math.abs(autresVentes) >= 1 && <Ligne libelle="Autres ajustements de ventes" montant={autresVentes} />}
          <Ligne libelle="Port payé par les clients" montant={m.port_client} />
          <Ligne libelle="Livraison gratuite remboursée par TikTok" montant={m.port_tiktok} aide="TikTok te paie le port qu'il offre au client" />
          {Math.abs(etiquettes) >= 1 && (
            <Ligne libelle="Étiquettes et retours achetés via TikTok" montant={etiquettes} />
          )}
          <Ligne libelle="Commission TikTok" montant={m.commission} aide={pctGmv(m.commission).slice(3)} />
          <Ligne libelle="Promotion Smart" montant={m.promo_smart} aide="frais du programme de promo TikTok" />
          <Ligne libelle="Commissions créateurs (affiliés)" montant={m.affilies} />
          {Math.abs(m.pub_gmv_max) >= 1 && <Ligne libelle="Pub GMV Max (retenue sur paiements)" montant={m.pub_gmv_max} />}
          {Math.abs(autresFrais) >= 1 && <Ligne libelle="Autres frais TikTok" montant={autresFrais} aide="éco-contribution, co-financement promo…" />}
          {Math.abs(autres) >= 1 && <Ligne libelle="Autres (litiges, pénalités, remboursements TikTok)" montant={autres} />}
          <Ligne libelle="= Versé sur ton compte" montant={m.verse} fort ton="vert" />
        </section>

        {/* 2. À côté */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-800">2. Ce que tu as payé à côté</h2>
          <p className="mb-3 text-xs text-slate-400">Hors TikTok, tout en HT : ta carte, tes envois, ta marchandise, la TVA sur tes ventes.</p>
          <Ligne
            libelle="Pub TikTok (GMV Max) payée par carte, HT"
            montant={-pubHT}
            aide={
              analyse.pubMajLe
                ? `${eur(m.pub_carte)} TTC relevés sur Qonto, TVA de ${eur(m.pub_carte - pubHT)} récupérée`
                : 'pas encore relevée : clique « Mettre à jour l’historique »'
            }
          />
          <Ligne libelle="Envoi des colis HT (estimation)" montant={-envoi} aide={`${valides.toLocaleString('fr-FR')} colis × ${eur2(h.envoiParColis)}`} />
          {lignesCouts
            .filter((l) => l.montant >= 0.5)
            .map((l) => (
              <Ligne key={l.libelle} libelle={`${l.libelle} HT`} montant={-l.montant} aide={l.aide} />
            ))}
          <Ligne
            libelle="TVA à reverser sur tes ventes"
            montant={-tvaVentes}
            aide={`${h.tauxTva} % inclus dans ${eur(m.revenu + m.port_client + m.port_tiktok)} encaissés (produits + port)`}
          />
          <Ligne libelle="= Total payé à côté" montant={-aCote} fort ton="rouge" />

          <div className="mt-4 rounded-xl bg-slate-50 p-3">
            <p className="mb-2 text-xs font-semibold text-slate-500">Tes coûts HT (modifiables, gardés sur cet ordi)</p>
            {(
              [
                ['envoiParColis', 'Envoi par colis'],
                ['coutParArticle', "Coût d'un pin's"],
                ['emballageParColis', 'Enveloppe par colis'],
                ['lettreParColis', 'Lettre par colis'],
                ['pochonParColis', 'Pochon par colis'],
                ['coutCrocs', 'Paire de Crocs'],
                ['coutFourrure', 'Fourrure'],
                ['tauxTva', 'Taux de TVA'],
              ] as const
            ).map(([k, l]) => (
              <label key={`${k}-${version}`} className="flex items-center justify-between gap-2 py-0.5 text-xs text-slate-600">
                {l}
                <span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    defaultValue={h[k]}
                    onChange={(e) => changer(k, e.target.value)}
                    className="w-20 rounded border border-slate-300 px-2 py-1 text-right tabular-nums"
                  />{' '}
                  {k === 'tauxTva' ? '%' : '€'}
                </span>
              </label>
            ))}
          </div>
        </section>

        {/* 3. Reste */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-800">3. Ce qu&apos;il te reste</h2>
          <p className="mb-3 text-xs text-slate-400">Hors taxe, avant tes autres charges (loyer, salaires, abonnements, impôt sur les bénéfices…).</p>
          <Ligne libelle="Versé par TikTok" montant={m.verse} />
          <Ligne libelle="Payé à côté (HT + TVA des ventes)" montant={-aCote} />
          <Ligne libelle="= Il te reste" montant={reste} fort ton={reste >= 0 ? 'vert' : 'rouge'} />
          <div className="mt-4 grid grid-cols-2 gap-2 text-center">
            <Mini titre="par commande" valeur={eur2(parCmd(reste))} />
            <Mini titre="panier moyen (GMV)" valeur={eur2(parCmd(m.ventes_brutes))} />
            <Mini titre="pub / GMV" valeur={m.ventes_brutes ? pct(m.pub_carte / m.ventes_brutes) : '—'} />
            <Mini titre="frais TikTok / GMV" valeur={m.ventes_brutes ? pct(Math.abs(m.frais) / m.ventes_brutes) : '—'} />
            <Mini titre="remboursé / GMV" valeur={m.ventes_brutes ? pct(Math.abs(m.remboursements) / m.ventes_brutes) : '—'} />
            <Mini titre="TVA nette à payer" valeur={eur(tvaVentes - tvaRecup)} />
            <Mini titre="annulations" valeur={m.commandes ? pct(m.annulees / m.commandes) : '—'} />
          </div>
          <p className="mt-4 text-xs text-slate-400">
            Les paiements TikTok sont comptés au mois de la commande ; ceux des dernières semaines ne sont pas encore
            tous versés
            {analyse.dernierPaiement ? ` (dernier paiement importé : ${new Date(analyse.dernierPaiement).toLocaleDateString('fr-FR')})` : ''}.
          </p>
        </section>
      </div>

      {/* Par mois */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-800">Mois par mois</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-right text-xs uppercase text-slate-400">
              <tr>
                <th className="py-1.5 text-left">Mois</th>
                <th>Commandes</th>
                <th>GMV</th>
                <th>Remboursé</th>
                <th>Frais TikTok</th>
                <th>Versé</th>
                <th>Pub HT</th>
                <th>Envoi + pin&apos;s HT</th>
                <th>TVA ventes</th>
                <th>Il reste</th>
                <th>/ commande</th>
              </tr>
            </thead>
            <tbody>
              {[...mois].reverse().map((x) => {
                const c = calcul(x, h);
                return (
                  <tr
                    key={x.mois}
                    onClick={() => setPeriode(x.mois)}
                    className={`cursor-pointer border-t border-slate-100 text-right hover:bg-slate-50 ${periode === x.mois ? 'bg-pink-50' : ''}`}
                  >
                    <td className="py-1.5 text-left font-medium capitalize">{nomMois(x.mois)}</td>
                    <td>{c.valides.toLocaleString('fr-FR')}</td>
                    <td>{eur(x.ventes_brutes)}</td>
                    <td className="text-red-600">{eur(x.remboursements)}</td>
                    <td className="text-red-600">{eur(x.frais)}</td>
                    <td className="font-semibold">{eur(x.verse)}</td>
                    <td className="text-red-600">{eur(-c.pubHT)}</td>
                    <td className="text-red-600">{eur(-(c.envoi + c.produits))}</td>
                    <td className="text-red-600">{eur(-c.tvaVentes)}</td>
                    <td className={`font-bold ${c.reste >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{eur(c.reste)}</td>
                    <td className="text-slate-500">{eur2(c.valides ? c.reste / c.valides : 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-400">Clique sur un mois pour voir son détail en haut.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-2">
          <h2 className="mb-3 font-semibold text-slate-800">Produits (par ventes)</h2>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs uppercase text-slate-400">
              <tr>
                <th className="py-1.5">Produit</th>
                <th className="text-right">Qté</th>
                <th className="text-right">Commandes</th>
                <th className="text-right">Ventes</th>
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
  );
}

function Mini({ titre, valeur }: { titre: string; valeur: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-2 py-2">
      <p className="font-bold tabular-nums text-slate-800">{valeur}</p>
      <p className="text-[11px] text-slate-400">{titre}</p>
    </div>
  );
}
