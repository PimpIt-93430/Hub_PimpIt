import { PageStockCompteur } from '../stock-paires/PageStockCompteur';

/** Stock de coques par pop-up (migration 0170 de l'app) — même écran que Stock de paires. */
export default async function StockCoquesPage({ searchParams }: { searchParams: Promise<{ popup?: string }> }) {
  const sp = await searchParams;
  return <PageStockCompteur categorie="coques" popupChoisi={sp.popup} />;
}
