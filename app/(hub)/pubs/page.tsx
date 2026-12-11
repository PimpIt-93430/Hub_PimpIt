import { CANAUX_PUB } from '@/lib/qonto';
import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Pubs (2026-12-11) : dépenses de pub par canal et par mois, relevées sur Qonto (lecture seule,
 * mises à jour avec l'import TikTok). Pour TikTok, on compare au GMV (ventes TikTok exactes) ; pour
 * Meta / Snap, les ventes du site ne sont pas séparées de TikTok dans le cache Shopify (et il ne
 * remonte qu'à septembre 2026) : on n'affiche pas de rapport ventes/pub trompeur. */
export default async function PubsPage() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const [{ data: lignes }, { data: analyse }] = await Promise.all([
    supabase.from('pub_mensuelle').select('canal, mois, montant, mis_a_jour_le'),
    supabase.rpc('tiktok_analyse'),
  ]);
  const gmvTikTok = new Map<string, number>(
    ((analyse as { parMois?: { mois: string; ventes_brutes: number }[] } | null)?.parMois ?? []).map((m) => [m.mois, Number(m.ventes_brutes) || 0]),
  );
  const mois = [...new Set((lignes ?? []).map((l) => l.mois))].sort().reverse();
  const val = (canal: string, m: string) => Number((lignes ?? []).find((l) => l.canal === canal && l.mois === m)?.montant ?? 0);
  const canaux = CANAUX_PUB.filter((c) => (lignes ?? []).some((l) => l.canal === c.canal));
  const totalCanal = (canal: string) => mois.reduce((t, m) => t + val(canal, m), 0);
  const totalMois = (m: string) => canaux.reduce((t, c) => t + val(c.canal, m), 0);
  const total = canaux.reduce((t, c) => t + totalCanal(c.canal), 0);
  const max = Math.max(1, ...mois.map(totalMois));
  const majLe = (lignes ?? []).reduce((d, l) => (l.mis_a_jour_le > d ? l.mis_a_jour_le : d), '');
  const eur = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const COULEURS: Record<string, string> = { meta: 'bg-blue-500', snap: 'bg-yellow-400', tiktok: 'bg-pink-500', google: 'bg-emerald-500' };

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900">Pubs</h1>
      <p className="mb-6 text-sm text-slate-400">
        Ce que tu paies en pub, canal par canal, relevé sur Qonto (montants TTC)
        {majLe ? ` · mis à jour le ${new Date(majLe).toLocaleDateString('fr-FR')}` : ''}. Mise à jour avec « Mettre à jour
        l&apos;historique » sur TikTok — Analyse, ou chaque nuit une fois la tâche automatique branchée.
      </p>

      <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-semibold uppercase text-slate-400">Total pubs</p>
          <p className="text-2xl font-bold tabular-nums">{eur(total)}</p>
        </div>
        {canaux.map((c) => (
          <div key={c.canal} className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase text-slate-400">
              <span className={`h-2.5 w-2.5 rounded-full ${COULEURS[c.canal]}`} />
              {c.libelle}
            </p>
            <p className="text-2xl font-bold tabular-nums">{eur(totalCanal(c.canal))}</p>
            <p className="text-xs text-slate-500">{total ? Math.round((totalCanal(c.canal) / total) * 100) : 0} % du total</p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-800">Mois par mois</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-right text-xs uppercase text-slate-400">
              <tr>
                <th className="py-1.5 text-left">Mois</th>
                {canaux.map((c) => (
                  <th key={c.canal}>{c.libelle.split(' ')[0]}</th>
                ))}
                <th>Total</th>
                <th className="w-1/4 text-left pl-4">Répartition</th>
                <th title="Ventes TikTok (GMV) ÷ pub TikTok du même mois">GMV TikTok / pub TikTok</th>
              </tr>
            </thead>
            <tbody>
              {mois.map((m) => {
                const t = totalMois(m);
                const g = gmvTikTok.get(m) ?? 0;
                const pt = val('tiktok', m);
                return (
                  <tr key={m} className="border-t border-slate-100 text-right">
                    <td className="py-1.5 text-left font-medium capitalize">
                      {new Date(`${m}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}
                    </td>
                    {canaux.map((c) => (
                      <td key={c.canal}>{val(c.canal, m) ? eur(val(c.canal, m)) : '—'}</td>
                    ))}
                    <td className="font-semibold">{eur(t)}</td>
                    <td className="pl-4">
                      <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" style={{ width: `${(t / max) * 100}%` }}>
                        {canaux.map((c) => (
                          <div key={c.canal} className={COULEURS[c.canal]} style={{ width: `${t ? (val(c.canal, m) / t) * 100 : 0}%` }} />
                        ))}
                      </div>
                    </td>
                    <td className={pt && g / pt < 3 ? 'text-red-600' : 'text-slate-600'}>{pt ? `× ${(g / pt).toFixed(1)}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-400">
          « GMV TikTok / pub TikTok » : combien de ventes TikTok pour 1 € de pub TikTok ce mois-là (en rouge sous × 3). Pour Meta et
          Snapchat, les ventes du site ne sont pas encore séparées de celles de TikTok dans le Hub : pas de rapport affiché pour ne pas
          tromper.
        </p>
      </section>
    </div>
  );
}
