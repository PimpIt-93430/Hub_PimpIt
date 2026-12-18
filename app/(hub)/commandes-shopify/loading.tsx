/** Affiché tout de suite au clic sur « Commandes Shopify », pendant que le serveur prépare la page
 * (synchro Shopify incluse) — retour utilisateur du 2026-12-18 : l'écran restait figé. */
export default function ChargementCommandesShopify() {
  return (
    <div className="animate-pulse">
      <div className="mb-1 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">Commandes Shopify</h1>
        <div className="h-9 w-44 rounded-xl bg-sky-100" />
      </div>
      <p className="mb-6 text-sm text-slate-400">Récupération des dernières commandes Shopify…</p>
      <div className="mb-4 flex gap-2">
        <div className="h-10 w-56 rounded-xl bg-slate-200" />
        <div className="h-10 w-40 rounded-xl bg-slate-200" />
      </div>
      <div className="mb-4 h-10 w-full max-w-md rounded-xl bg-slate-200" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-16 rounded-xl border border-slate-200 bg-white" />
        ))}
      </div>
    </div>
  );
}
