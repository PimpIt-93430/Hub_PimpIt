import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { chargerBesoins, type CategorieCompteur } from './actions';
import { StockPairesClient } from './StockPairesClient';

/** Page commune Stock de paires / Stock de coques (demandes du 2026-12-22) : stock voulu par
 * pop-up, puis compteur des ventes SumUp — à ramener = stock voulu − restantes (départ + reçues −
 * vendues) − en route. La commande du pop-up suit ces chiffres jusqu'à ce que le local commence. */
export async function PageStockCompteur({ categorie, popupChoisi }: { categorie: CategorieCompteur; popupChoisi?: string }) {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const coques = categorie === 'coques';
  const colonneCompteur = coques ? 'coques_compteur_depuis' : 'chaussures_compteur_depuis';
  const [{ data: popUps }, { data: stock }, { data: initiaux }] = await Promise.all([
    supabase.from('pop_ups').select(`id, nom, actif, est_local, ${colonneCompteur}`).eq('actif', true).eq('est_local', false).order('nom'),
    coques
      ? supabase.from('coques_stock').select('id, couleur, taille:modele')
      : supabase.from('chaussures_stock').select('id, couleur, taille').order('couleur').order('taille'),
    supabase.from(coques ? 'coques_stock_pop_up' : 'chaussures_stock_pop_up').select(`pop_up_id, produit_id:${coques ? 'coque_id' : 'chaussure_id'}, stock_initial`),
  ]);
  const liste = ((popUps ?? []) as unknown as Record<string, string | null>[]).map((p) => ({
    id: p.id as string,
    nom: p.nom as string,
    compteur_depuis: p[colonneCompteur] ?? null,
  }));
  const choisi = liste.find((p) => p.id === popupChoisi) ?? liste[0];
  const besoins = choisi?.compteur_depuis ? await chargerBesoins(choisi.id, categorie).catch(() => []) : [];
  const mot = coques ? 'coques' : 'paires';

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Stock de {mot}</h1>
      <p className="mb-6 text-sm text-slate-400">
        Stock voulu de chaque pop-up, {coques ? 'modèle par modèle' : 'pointure par pointure'} (modifiable à tout moment). Une
        fois le compteur démarré, chaque vente SumUp est comptée : {mot} à ramener = stock voulu − {mot} restantes (départ +
        reçues − vendues). La commande du pop-up se met à jour chaque nuit jusqu&apos;à ce que le local commence à la préparer.
      </p>
      {choisi ? (
        <StockPairesClient
          key={choisi.id}
          categorie={categorie}
          popUps={liste}
          popUp={choisi}
          stock={(stock ?? []) as unknown as { id: string; couleur: string; taille: string }[]}
          initiaux={Object.fromEntries(
            ((initiaux ?? []) as unknown as { pop_up_id: string; produit_id: string; stock_initial: number }[])
              .filter((i) => i.pop_up_id === choisi.id)
              .map((i) => [i.produit_id, i.stock_initial]),
          )}
          besoinsInitiaux={besoins}
        />
      ) : (
        <p className="text-sm text-slate-500">Aucun pop-up actif.</p>
      )}
    </div>
  );
}
