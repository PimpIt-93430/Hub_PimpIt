import { chargerPinsPerso } from './actions';
import { PinsPersoClient } from './PinsPersoClient';

/** File d'impression des pin's personnalisés (travail de nuit du 2026-12-10, à valider) : chaque
 * photo déposée par un client sur le site, avec la commande, le client, et un bouton « imprimé ».
 * Évite d'ouvrir chaque commande pour retrouver la photo. */
export default async function PinsPersoPage() {
  const pins = await chargerPinsPerso();
  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Pin&apos;s perso à imprimer</h1>
      <p className="mb-6 text-sm text-slate-400">
        Photos envoyées par les clients pour leurs pin&apos;s personnalisés (commandes des 45 derniers jours pas encore préparées au local). Clique « PDF à imprimer » :
        les photos du PDF passent automatiquement en « imprimé », le prochain PDF ne contiendra que les nouvelles.
      </p>
      <PinsPersoClient pins={pins} />
    </div>
  );
}
