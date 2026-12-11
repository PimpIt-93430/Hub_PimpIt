import Link from 'next/link';

import { exigerAdmin } from '@/lib/roles';
import { etatConnexion } from '@/lib/tiktok';
import { chargerAnalyse } from './actions';
import { AnalyseTikTokClient } from './AnalyseTikTokClient';

/** TikTok — Analyse (2026-12-11, à valider) : connexion à l'API TikTok Shop (lecture seule), import
 * de l'historique (commandes + relevés financiers) et tableau de bord gains / dépenses. */
export default async function AnalyseTikTokPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; erreur?: string }>;
}) {
  await exigerAdmin();
  const sp = await searchParams;
  const [etat, analyse] = await Promise.all([etatConnexion(), chargerAnalyse()]);

  return (
    <div>
      <div className="mb-1 flex items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-900">TikTok — Analyse</h1>
        <Link href="/tiktok-shop" className="text-sm text-sky-600 underline">
          ← Fiches TikTok
        </Link>
      </div>
      <p className="mb-6 text-sm text-slate-400">
        Données lues via l&apos;API TikTok Shop (lecture seule : rien n&apos;est modifié sur TikTok).
      </p>

      {sp.ok && (
        <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          ✅ TikTok Shop autorisé{sp.ok !== '1' ? ` (${sp.ok})` : ''}. Lance maintenant l&apos;import de l&apos;historique.
        </p>
      )}
      {sp.erreur && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">❌ {sp.erreur}</p>}

      <AnalyseTikTokClient etat={etat} analyse={analyse} />
    </div>
  );
}
