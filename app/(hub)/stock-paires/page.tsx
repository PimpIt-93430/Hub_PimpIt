import { PageStockCompteur } from './PageStockCompteur';

export default async function StockPairesPage({ searchParams }: { searchParams: Promise<{ popup?: string }> }) {
  const sp = await searchParams;
  return <PageStockCompteur categorie="chaussures" popupChoisi={sp.popup} />;
}
