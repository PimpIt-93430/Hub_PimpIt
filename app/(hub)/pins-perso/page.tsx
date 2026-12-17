import { chargerPinsPerso } from './actions';
import { PinsPersoClient } from './PinsPersoClient';

/** File d'impression des pin's personnalisés : chaque photo déposée par un client sur le site, avec
 * la commande, le client, et un bouton « imprimé ». `?commandes=#32887,#32890` (bouton « Pin's
 * perso » à côté de « Ouvrir le PDF » des étiquettes) ouvre directement les photos de ce lot. */
export default async function PinsPersoPage({ searchParams }: { searchParams: Promise<{ commandes?: string }> }) {
  const sp = await searchParams;
  const commandesLot = (sp.commandes ?? '')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  const pins = await chargerPinsPerso();
  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Pin&apos;s perso à imprimer</h1>
      <p className="mb-6 text-sm text-slate-400">
        Photos envoyées par les clients pour leurs pin&apos;s personnalisés. « PDF à imprimer » : les photos passent en « imprimé »,
        le prochain PDF ne contiendra que les nouvelles. Pour refaire un pin&apos;s raté : coche la photo (ou va dans « Réimprimer »
        pour une ancienne commande), puis « PDF de la sélection ».
      </p>
      <PinsPersoClient key={commandesLot.join(',')} pins={pins} commandesLot={commandesLot} />
    </div>
  );
}
