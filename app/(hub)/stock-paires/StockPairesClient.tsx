'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  actualiserCommande,
  arreterCompteur,
  definirStockInitialPopUp,
  demarrerCompteur,
  type BesoinChaussure,
  type CategorieCompteur,
} from './actions';

const COULEURS = ['Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Marron', 'Enfant Noir', 'Enfant Violet'];
const TAILLES = ['36-37', '38-39', '40-41', '41-42', '43-44', '45-46', '23-24', '25-26', '27-28', '29-30', '31-32', '33-34', '35-36'];
// Coques (migration 0170) : une ligne par couleur, une case par modèle (champ `taille`).
const MODELES = ['13/14/15', '13/14 Pro', '13/14 Pro Max', '15 Plus', '15 Pro', '15 Pro Max', '16', '16 Plus', '16 Pro', '16 Pro Max', '17', '17 Pro', '17 Pro Max'];
const GRILLE = {
  chaussures: { lignes: COULEURS, cases: TAILLES, chemin: '/stock-paires', mot: 'paires', enfants: true },
  coques: { lignes: ['Noir', 'Rose'], cases: MODELES, chemin: '/stock-coques', mot: 'coques', enfants: false },
} as const;

type PopUp = { id: string; nom: string; compteur_depuis: string | null };

function CaseStock({ valeur, onEnregistrer }: { valeur: number; onEnregistrer: (n: number) => void }) {
  const [texte, setTexte] = useState(valeur > 0 ? String(valeur) : '');
  const enregistrer = () => {
    const n = texte.trim() === '' ? 0 : Number(texte);
    if (Number.isInteger(n) && n >= 0 && n !== valeur) onEnregistrer(n);
  };
  return (
    <input
      value={texte}
      onChange={(e) => setTexte(e.target.value.replace(/[^0-9]/g, ''))}
      onBlur={enregistrer}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      inputMode="numeric"
      placeholder="0"
      className="h-9 w-14 rounded-lg border border-slate-200 text-center text-sm font-semibold text-slate-800 focus:border-pink-400 focus:outline-none"
    />
  );
}

export function StockPairesClient({
  popUps,
  popUp,
  stock,
  initiaux,
  besoinsInitiaux,
  categorie = 'chaussures',
}: {
  categorie?: CategorieCompteur;
  popUps: PopUp[];
  popUp: PopUp;
  stock: { id: string; couleur: string; taille: string }[];
  initiaux: Record<string, number>;
  besoinsInitiaux: BesoinChaussure[];
}) {
  const router = useRouter();
  const [enCours, demarrer] = useTransition();
  const [erreur, setErreur] = useState<string | null>(null);
  const [besoins, setBesoins] = useState(besoinsInitiaux);
  const besoinParId = new Map(besoins.map((b) => [b.chaussure_id, b]));
  const grille = GRILLE[categorie];
  const actif = !!popUp.compteur_depuis;

  // Cases du stock voulu : enregistrées en arrière-plan, sans recharger la page ni griser les
  // boutons (retour du 2026-12-22 : « démarrer » restait grisé pendant la saisie).
  const [casesEnCours, setCasesEnCours] = useState(0);
  const enregistrerCase = (chaussureId: string, n: number) => {
    setErreur(null);
    setCasesEnCours((x) => x + 1);
    definirStockInitialPopUp(popUp.id, chaussureId, n, categorie)
      .catch((e) => setErreur(e instanceof Error ? e.message : String(e)))
      .finally(() => setCasesEnCours((x) => x - 1));
  };

  const lancer = (f: () => Promise<unknown>) => {
    setErreur(null);
    demarrer(async () => {
      try {
        await f();
        router.refresh();
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    });
  };

  const totaux = { adultes: 0, enfants: 0, aRamener: 0 };
  for (const b of besoins) {
    if (b.couleur.startsWith('Enfant')) totaux.enfants += b.vendues;
    else totaux.adultes += b.vendues;
    totaux.aRamener += b.a_ramener;
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {popUps.map((p) => (
          <button
            key={p.id}
            onClick={() => router.push(`${grille.chemin}?popup=${p.id}`)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
              p.id === popUp.id ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {p.nom}
            {p.compteur_depuis ? ' ●' : ''}
          </button>
        ))}
      </div>

      {erreur && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erreur}</p>}

      <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          {actif ? (
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-700">
              Compteur démarré le{' '}
              {new Date(popUp.compteur_depuis!).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          ) : (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-700">
              Compteur pas démarré : l&apos;app garde la saisie à la main
            </span>
          )}
          {casesEnCours > 0 && <span className="text-xs text-slate-400">Enregistrement…</span>}
          <button
            disabled={enCours}
            onClick={() => {
              const premier = actif
                ? `Repartir de zéro pour ${popUp.nom} ? Les ventes comptées jusqu'ici seront oubliées et le stock voulu deviendra le stock de départ.`
                : `Démarrer le compteur de ${popUp.nom} maintenant ? Les ventes seront comptées à partir de cet instant (les précédentes sont oubliées).`;
              if (!confirm(premier)) return;
              // Repartir de zéro : deuxième confirmation (demande du 2026-12-22).
              if (
                actif &&
                !confirm(
                  `Sûr ? ${popUp.nom} doit avoir en main tout son stock voulu de ${grille.mot} MAINTENANT, sinon ce qui manque ne sera jamais ramené.`,
                )
              )
                return;
              lancer(() => demarrerCompteur(popUp.id, categorie));
            }}
            className="rounded-lg bg-pink-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-pink-700 disabled:opacity-60"
          >
            {actif ? 'Repartir de zéro aujourd’hui' : 'Démarrer le compteur des ventes'}
          </button>
          {actif && (
            <>
              <button
                disabled={enCours}
                onClick={() => lancer(async () => setBesoins(await actualiserCommande(popUp.id, categorie)))}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
              >
                Actualiser les ventes
              </button>
              <button
                disabled={enCours}
                onClick={() => {
                  if (confirm(`Arrêter le compteur de ${popUp.nom} ? L'app reviendra à la saisie à la main.`))
                    lancer(() => arreterCompteur(popUp.id, categorie));
                }}
                className="text-sm font-semibold text-red-600 hover:underline disabled:opacity-60"
              >
                Arrêter
              </button>
            </>
          )}
        </div>
        {actif && (
          <p className="text-sm text-slate-600">
            Vendues depuis le démarrage :{' '}
            {grille.enfants ? (
              <>
                <b>{totaux.adultes}</b> adultes · <b>{totaux.enfants}</b> enfants
              </>
            ) : (
              <b>{totaux.adultes}</b>
            )}{' '}
            — à ramener :{' '}
            <b className="text-pink-600">{totaux.aRamener}</b>
          </p>
        )}
      </div>

      {grille.lignes.map((couleur) => {
        const cases = grille.cases.map((t) => stock.find((s) => s.couleur === couleur && s.taille === t)).filter(Boolean) as {
          id: string;
          couleur: string;
          taille: string;
        }[];
        if (cases.length === 0) return null;
        return (
          <div key={couleur} className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
            <p className="mb-3 font-bold text-slate-900">
              {couleur} <span className="text-xs font-normal text-slate-400">— stock voulu</span>
            </p>
            <div className="flex flex-wrap gap-4">
              {cases.map((c) => {
                const b = besoinParId.get(c.id);
                return (
                  <div key={c.id} className="flex flex-col items-center">
                    <span className="mb-1 text-[11px] font-semibold text-slate-400">{c.taille}</span>
                    <CaseStock
                      valeur={initiaux[c.id] ?? 0}
                      onEnregistrer={(n) => enregistrerCase(c.id, n)}
                    />
                    {actif && b && (
                      <span className="mt-1 text-center text-[10px] leading-tight text-slate-500">
                        {b.vendues > 0 && <span className="block">{b.vendues} vendue{b.vendues > 1 ? 's' : ''}</span>}
                        <span className={`block ${b.stock_estime < 0 ? 'font-bold text-red-600' : ''}`}>reste {b.stock_estime}</span>
                        {b.a_ramener > 0 && <span className="block font-bold text-pink-600">à ramener {b.a_ramener}</span>}
                        {b.en_route > 0 && <span className="block text-sky-600">en route {b.en_route}</span>}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
