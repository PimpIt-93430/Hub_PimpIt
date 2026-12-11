'use client';

import { useMemo, useState, useTransition } from 'react';

import { marquerImprimeAction, marquerImprimesAction, type PinPerso } from './actions';

function dateCourte(iso: string) {
  return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

function joursDepuis(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

export function PinsPersoClient({ pins }: { pins: PinPerso[] }) {
  const [filtre, setFiltre] = useState<'a_imprimer' | 'imprimes' | 'tous'>('a_imprimer');
  const [enCours, startTransition] = useTransition();
  const [erreur, setErreur] = useState<string | null>(null);
  const [pdfEnCours, setPdfEnCours] = useState(false);

  const visibles = useMemo(
    () =>
      pins.filter((p) => (filtre === 'tous' ? true : filtre === 'imprimes' ? p.imprimeLe : !p.imprimeLe)),
    [pins, filtre],
  );
  const nbAImprimer = pins.filter((p) => !p.imprimeLe).length;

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

  /** Ouvre chaque photo à imprimer dans un onglet (le navigateur peut demander d'autoriser les
   * fenêtres multiples la première fois). */
  function toutOuvrir() {
    visibles.forEach((p) => window.open(p.imageUrl, '_blank', 'noopener'));
  }

  /** PDF prêt à imprimer (même mise en page que le design Canva « Pin's perso ») des photos
   * affichées, avec le numéro de commande à côté de chaque pin's — cf. lib/pins-perso-pdf.ts. */
  async function genererPdf() {
    setErreur(null);
    setPdfEnCours(true);
    const fenetre = window.open('', '_blank'); // ouverte tout de suite, sinon bloquée comme pop-up
    try {
      // « 2/5 » : rang de la photo parmi TOUTES les photos de la commande (pas seulement celles du
      // PDF), pour qu'une commande imprimée en deux fois reste lisible.
      const totaux = new Map<string, number>();
      const rangParPhoto = new Map<string, number>();
      pins.forEach((p) => {
        const n = (totaux.get(p.commandeNom) ?? 0) + 1;
        totaux.set(p.commandeNom, n);
        rangParPhoto.set(p.imageUrl, n);
      });
      const corps = visibles.map((p) => ({
        imageUrl: p.imageUrl,
        commandeNom: p.commandeNom,
        rang: rangParPhoto.get(p.imageUrl),
        total: totaux.get(p.commandeNom),
      }));
      // Généré dans le navigateur : pas de limite de taille serveur, et le navigateur décode tous
      // les formats de photo (cf. lib/pins-perso-pdf.ts).
      const { genererPdfPinsPerso } = await import('@/lib/pins-perso-pdf');
      const octets = await genererPdfPinsPerso(corps);
      const url = URL.createObjectURL(new Blob([octets as BlobPart], { type: 'application/pdf' }));
      if (fenetre) fenetre.location.href = url;
      else window.open(url, '_blank');
      // Le PDF est sorti : ces photos passent en « imprimé », le prochain PDF ne contiendra que les
      // nouvelles. Une photo ratée se remet « à imprimer » en recliquant sur « ✓ Imprimé ».
      const nouveaux = visibles.filter((p) => !p.imprimeLe);
      if (nouveaux.length > 0) {
        await marquerImprimesAction(
          nouveaux.map((p) => ({ imageUrl: p.imageUrl, shopifyId: p.shopifyId, commandeNom: p.commandeNom })),
        );
      }
    } catch (e) {
      fenetre?.close();
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setPdfEnCours(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(
          [
            ['a_imprimer', `À imprimer (${nbAImprimer})`],
            ['imprimes', 'Imprimés'],
            ['tous', 'Tous'],
          ] as const
        ).map(([v, label]) => (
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
        {visibles.length > 0 && (
          <>
            <button
              onClick={genererPdf}
              disabled={pdfEnCours}
              className="ml-auto rounded-lg bg-pink-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {pdfEnCours ? 'PDF en cours…' : `PDF à imprimer (${visibles.length})`}
            </button>
            <button onClick={toutOuvrir} className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white">
              Ouvrir les {visibles.length} photos
            </button>
          </>
        )}
      </div>

      {erreur && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erreur}</p>}

      {visibles.length === 0 ? (
        <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
          {filtre === 'a_imprimer' ? "Aucun pin's perso à imprimer 🎉" : 'Rien ici.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visibles.map((p) => {
            const age = joursDepuis(p.creeLe);
            return (
              <div
                key={p.imageUrl}
                className={`flex flex-col rounded-2xl border-2 bg-white p-3 ${
                  p.imprimeLe ? 'border-emerald-200 opacity-70' : age >= 3 ? 'border-red-300' : 'border-slate-200'
                }`}
              >
                <a href={p.imageUrl} target="_blank" rel="noreferrer" className="mb-2 block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.imageUrl}
                    alt={`Pin's perso ${p.commandeNom}`}
                    loading="lazy"
                    className="aspect-square w-full rounded-xl bg-slate-50 object-contain"
                  />
                </a>
                <div className="flex items-baseline justify-between">
                  <span className="font-bold text-slate-900">{p.commandeNom}</span>
                  <span className={`text-xs font-semibold ${age >= 3 ? 'text-red-600' : 'text-slate-400'}`}>
                    {dateCourte(p.creeLe)} · {age} j
                  </span>
                </div>
                <span className="text-sm text-slate-600">{p.client}</span>
                <span className="mt-1 text-xs text-slate-500">
                  {p.titreProduit}
                  {p.variante ? ` — ${p.variante}` : ''} · <b className="text-pink-600">×{p.quantite}</b>
                </span>
                {p.autresProprietes.map((x) => (
                  <span key={x.nom} className="text-xs font-semibold text-pink-600">
                    {x.nom} : {x.valeur}
                  </span>
                ))}
                <div className="mt-3 flex gap-2">
                  <a
                    href={p.imageUrl}
                    download
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 rounded-lg bg-slate-100 px-2 py-1.5 text-center text-sm font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    Télécharger
                  </a>
                  <button
                    disabled={enCours}
                    onClick={() => basculer(p)}
                    className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-semibold ${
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
    </div>
  );
}
