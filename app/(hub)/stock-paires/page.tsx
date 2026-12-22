import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { chargerBesoins } from './actions';
import { StockPairesClient } from './StockPairesClient';

/** Stock de paires par pop-up (demande du 2026-12-22) : stock initial pointure par pointure, puis
 * compteur des ventes SumUp — à ramener = vendues − reçues − en route depuis le démarrage. La
 * commande du pop-up suit ces chiffres jusqu'à ce que le local commence à la préparer. */
export default async function StockPairesPage({ searchParams }: { searchParams: Promise<{ popup?: string }> }) {
  await exigerAdmin();
  const sp = await searchParams;
  const supabase = await creerClientSupabaseServeur();
  const [{ data: popUps }, { data: stock }, { data: initiaux }] = await Promise.all([
    supabase.from('pop_ups').select('id, nom, actif, est_local, chaussures_compteur_depuis').eq('actif', true).eq('est_local', false).order('nom'),
    supabase.from('chaussures_stock').select('id, couleur, taille').order('couleur').order('taille'),
    supabase.from('chaussures_stock_pop_up').select('pop_up_id, chaussure_id, stock_initial'),
  ]);
  const liste = (popUps ?? []) as { id: string; nom: string; chaussures_compteur_depuis: string | null }[];
  const choisi = liste.find((p) => p.id === sp.popup) ?? liste[0];
  const besoins = choisi?.chaussures_compteur_depuis ? await chargerBesoins(choisi.id).catch(() => []) : [];

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Stock de paires</h1>
      <p className="mb-6 text-sm text-slate-400">
        Stock initial de chaque pop-up, pointure par pointure. Une fois le compteur démarré, chaque vente SumUp est
        comptée : la commande du pop-up propose de ramener les paires vendues (moins celles déjà reçues ou en route),
        et se met à jour chaque nuit jusqu&apos;à ce que le local commence à la préparer.
      </p>
      {choisi ? (
        <StockPairesClient
          key={choisi.id}
          popUps={liste}
          popUp={choisi}
          stock={(stock ?? []) as { id: string; couleur: string; taille: string }[]}
          initiaux={Object.fromEntries(
            ((initiaux ?? []) as { pop_up_id: string; chaussure_id: string; stock_initial: number }[])
              .filter((i) => i.pop_up_id === choisi.id)
              .map((i) => [i.chaussure_id, i.stock_initial]),
          )}
          besoinsInitiaux={besoins}
        />
      ) : (
        <p className="text-sm text-slate-500">Aucun pop-up actif.</p>
      )}
    </div>
  );
}
