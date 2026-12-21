'use client';

import { useMemo, useState, useTransition } from 'react';

import { marquerImprimeAction, marquerImprimesAction, type PinPerso } from './actions';

function dateCourte(iso: string) {
  return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

function joursDepuis(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

function normaliserNom(nom: string) {
  return nom.trim().replace(/^#?/, '#');
}

type Filtre = 'lot' | 'a_imprimer' | 'imprimes' | 'reimprimer';

/** `commandesLot` : numéros de commande passés par le bouton « Pin's perso » à côté de « Ouvrir le
 * PDF » des étiquettes (Commandes Shopify) — onglet « Ce lot », tout coché, prêt pour le PDF.
 * Réimpression (demande du 2026-12-17) : chaque photo a une case à cocher, l'onglet « Réimprimer »
 * contient aussi les anciennes commandes (60 jours) avec une recherche par numéro/client. */
export function PinsPersoClient({ pins, commandesLot }: { pins: PinPerso[]; commandesLot: string[] }) {
  const lot = useMemo(() => new Set(commandesLot.map(normaliserNom)), [commandesLot]);
  const pinsLot = useMemo(() => pins.filter((p) => lot.has(normaliserNom(p.commandeNom))), [pins, lot]);

  const [filtre, setFiltre] = useState<Filtre>(lot.size > 0 ? 'lot' : 'a_imprimer');
  const [recherche, setRecherche] = useState('');
  const [selection, setSelection] = useState<Set<string>>(() => new Set(pinsLot.map((p) => p.imageUrl)));
  const [enCours, startTransition] = useTransition();
  const [erreur, setErreur] = useState<string | null>(null);
  const [pdfEnCours, setPdfEnCours] = useState(false);

  const visibles = useMemo(() => {
    if (filtre === 'lot') return pinsLot;
    if (filtre === 'a_imprimer') return pins.filter((p) => p.aPreparer && !p.imprimeLe);
    if (filtre === 'imprimes') return pins.filter((p) => p.aPreparer && p.imprimeLe);
    const q = recherche.trim().toLowerCase().replace(/^#/, '');
    const tous = [...pins].reverse(); // les plus récentes d'abord pour retrouver une commande
    if (!q) return tous;
    return tous.filter((p) => p.commandeNom.toLowerCase().includes(q) || (p.client ?? '').toLowerCase().includes(q));
  }, [pins, pinsLot, filtre, recherche]);

  const nbAImprimer = pins.filter((p) => p.aPreparer && !p.imprimeLe).length;
  const selectionnes = pins.filter((p) => selection.has(p.imageUrl));
  const tousVisiblesCoches = visibles.length > 0 && visibles.every((p) => selection.has(p.imageUrl));

  function cocher(url: string) {
    setSelection((s) => {
      const n = new Set(s);
      if (n.has(url)) n.delete(url);
      else n.add(url);
      return n;
    });
  }

  function cocherVisibles() {
    setSelection((s) => {
      const n = new Set(s);
      if (tousVisiblesCoches) visibles.forEach((p) => n.delete(p.imageUrl));
      else visibles.forEach((p) => n.add(p.imageUrl));
      return n;
    });
  }

  function cocherCommande(commandeNom: string) {
    const photos = pins.filter((p) => p.commandeNom === commandeNom);
    setSelection((s) => {
      const n = new Set(s);
      const toutes = photos.every((p) => n.has(p.imageUrl));
      photos.forEach((p) => (toutes ? n.delete(p.imageUrl) : n.add(p.imageUrl)));
      return n;
    });
  }

  function basculer(p: PinPerso) {
    setErreur(null);
    startTransition(async () => {
      try {
        await marquerImprimeAction(p.imageUrl, p.shopifyId, p.commandeNom, !p.imprimeLe);
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    });
  }

  /** PDF prêt à imprimer (même mise en page que le design Canva « Pin's perso »), avec le numéro de
   * commande à côté de chaque pin's — cf. lib/pins-perso-pdf.ts. Les photos pas encore imprimées
   * passent en « imprimé » ; une réimpression ne change rien aux autres. */
  async function genererPdf(liste: PinPerso[], viderSelection: boolean) {
    if (liste.length === 0) return;
    setErreur(null);
    setPdfEnCours(true);
    const fenetre = window.open('', '_blank'); // ouverte tout de suite, sinon bloquée comme pop-up
    try {
      // « 2/5 » : rang du pin's parmi TOUS les pin's perso de la commande. Une photo commandée en
      // « Quantité 2 » (ou ×2) sort 2 fois dans le PDF (demande du 2026-12-21).
      const totaux = new Map<string, number>();
      const premierRang = new Map<string, number>();
      pins.forEach((p) => {
        const deja = totaux.get(p.commandeNom) ?? 0;
        premierRang.set(p.imageUrl, deja + 1);
        totaux.set(p.commandeNom, deja + p.exemplaires);
      });
      const corps = liste.flatMap((p) =>
        Array.from({ length: p.exemplaires }, (_, k) => ({
          imageUrl: p.imageUrl,
          commandeNom: p.commandeNom,
          rang: (premierRang.get(p.imageUrl) ?? 1) + k,
          total: totaux.get(p.commandeNom),
        })),
      );
      const { genererPdfPinsPerso } = await import('@/lib/pins-perso-pdf');
      const octets = await genererPdfPinsPerso(corps);
      const url = URL.createObjectURL(new Blob([octets as BlobPart], { type: 'application/pdf' }));
      if (fenetre) fenetre.location.href = url;
      else window.open(url, '_blank');
      const nouveaux = liste.filter((p) => !p.imprimeLe);
      if (nouveaux.length > 0) {
        await marquerImprimesAction(
          nouveaux.map((p) => ({ imageUrl: p.imageUrl, shopifyId: p.shopifyId, commandeNom: p.commandeNom })),
        );
      }
      if (viderSelection) setSelection(new Set());
    } catch (e) {
      fenetre?.close();
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setPdfEnCours(false);
    }
  }

  const onglets: [Filtre, string][] = [
    ...(lot.size > 0 ? ([['lot', `Ce lot d'étiquettes (${pinsLot.length})`]] as [Filtre, string][]) : []),
    ['a_imprimer', `À imprimer (${nbAImprimer})`],
    ['imprimes', 'Imprimés'],
    ['reimprimer', 'Réimprimer (anciennes commandes)'],
  ];

  return (
    <div className="pb-24">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {onglets.map(([v, label]) => (
          <button
            key={v}
            onClick={() => setFiltre(v)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
              filtre === v ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
        {filtre === 'a_imprimer' && visibles.length > 0 && (
          <button
            onClick={() => genererPdf(visibles, false)}
            disabled={pdfEnCours}
            className="ml-auto rounded-lg bg-pink-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {pdfEnCours ? 'PDF en cours…' : `PDF à imprimer (${visibles.reduce((n, p) => n + p.exemplaires, 0)} pin's)`}
          </button>
        )}
      </div>

      {filtre === 'reimprimer' && (
        <div className="mb-4">
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Chercher un numéro de commande (ex. 32887) ou un client…"
            className="w-full max-w-md rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-pink-400 focus:outline-none"
          />
          <p className="mt-1 text-xs text-slate-400">
            Coche les photos ratées (ou « Toute la commande »), puis « PDF de la sélection » en bas.
          </p>
        </div>
      )}
      {filtre === 'lot' && pinsLot.length === 0 && (
        <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500">
          Aucun pin&apos;s perso avec photo dans ce lot d&apos;étiquettes.
        </p>
      )}

      {visibles.length > 0 && (
        <button onClick={cocherVisibles} className="mb-3 text-sm font-semibold text-pink-600 hover:underline">
          {tousVisiblesCoches ? 'Tout décocher' : `Tout cocher (${visibles.length})`}
        </button>
      )}

      {erreur && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erreur}</p>}

      {visibles.length === 0 ? (
        filtre !== 'lot' && (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            {filtre === 'a_imprimer' ? "Aucun pin's perso à imprimer 🎉" : 'Rien ici.'}
          </p>
        )
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visibles.map((p) => {
            const age = joursDepuis(p.creeLe);
            const coche = selection.has(p.imageUrl);
            return (
              <div
                key={p.imageUrl}
                className={`relative flex flex-col rounded-2xl border-2 bg-white p-3 ${
                  coche
                    ? 'border-pink-500 ring-2 ring-pink-200'
                    : p.imprimeLe
                      ? 'border-emerald-200'
                      : age >= 3 && p.aPreparer
                        ? 'border-red-300'
                        : 'border-slate-200'
                }`}
              >
                <label className="absolute left-4 top-4 z-10 flex cursor-pointer items-center gap-1.5 rounded-lg bg-white/90 px-2 py-1 text-xs font-bold text-slate-700 shadow">
                  <input type="checkbox" checked={coche} onChange={() => cocher(p.imageUrl)} className="h-4 w-4 accent-pink-600" />
                  {coche ? 'Sélectionnée' : 'Sélectionner'}
                </label>
                <button type="button" onClick={() => cocher(p.imageUrl)} className="mb-2 block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.imageUrl}
                    alt={`Pin's perso ${p.commandeNom}`}
                    loading="lazy"
                    className="aspect-square w-full rounded-xl bg-slate-50 object-contain"
                  />
                </button>
                <div className="flex items-baseline justify-between">
                  <span className="font-bold text-slate-900">{p.commandeNom}</span>
                  <span className={`text-xs font-semibold ${age >= 3 && p.aPreparer ? 'text-red-600' : 'text-slate-400'}`}>
                    {dateCourte(p.creeLe)} · {age} j
                  </span>
                </div>
                <span className="text-sm text-slate-600">{p.client}</span>
                <span className="mt-1 text-xs text-slate-500">
                  {p.titreProduit}
                  {p.variante && p.exemplaires === 1 ? ` — ${p.variante}` : ''} ·{' '}
                  <b className={p.exemplaires > 1 ? 'rounded bg-pink-600 px-1.5 text-white' : 'text-pink-600'}>
                    {p.exemplaires > 1 ? `${p.exemplaires} pin's de cette photo` : '×1'}
                  </b>
                </span>
                {p.autresProprietes.map((x) => (
                  <span key={x.nom} className="text-xs font-semibold text-pink-600">
                    {x.nom} : {x.valeur}
                  </span>
                ))}
                {!p.aPreparer && <span className="mt-1 text-[11px] font-semibold text-slate-400">Commande déjà partie</span>}
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => cocherCommande(p.commandeNom)}
                    className="flex-1 rounded-lg bg-slate-100 px-2 py-1.5 text-center text-xs font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    Toute la commande
                  </button>
                  <a
                    href={p.imageUrl}
                    download
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-slate-100 px-2 py-1.5 text-center text-xs font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    Photo
                  </a>
                  <button
                    disabled={enCours}
                    onClick={() => basculer(p)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold ${
                      p.imprimeLe ? 'bg-emerald-100 text-emerald-700' : 'bg-pink-600 text-white hover:bg-pink-700'
                    }`}
                  >
                    {p.imprimeLe ? '✓ Imprimé' : 'Marquer imprimé'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectionnes.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 mx-auto flex w-fit items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-xl">
          <span className="text-sm font-semibold">
            {selectionnes.length} photo{selectionnes.length > 1 ? 's' : ''} sélectionnée{selectionnes.length > 1 ? 's' : ''}
          </span>
          <button onClick={() => setSelection(new Set())} className="text-xs font-semibold text-white/70 hover:text-white">
            Vider
          </button>
          <button
            onClick={() => genererPdf(selectionnes, true)}
            disabled={pdfEnCours}
            className="rounded-lg bg-pink-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-pink-700 disabled:opacity-60"
          >
            {pdfEnCours ? 'PDF en cours…' : 'PDF de la sélection'}
          </button>
        </div>
      )}
    </div>
  );
}
