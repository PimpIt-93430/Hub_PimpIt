import Link from 'next/link';

import { exigerAdmin } from '@/lib/roles';
import { COMMISSION_PROPOSEE, listerCreateurs, regionsTikTok } from '@/lib/tiktok-affilie';
import { CreateursClient } from './CreateursClient';

/** TikTok — Créateurs (2026-12-11) : l'assistant cherche des créateurs (API Affiliate, lecture
 * seule) et prépare des invitations à valider. Aucune invitation n'est envoyée d'ici. */
export default async function CreateursPage() {
  await exigerAdmin();
  const [createurs, regions] = await Promise.all([listerCreateurs(), regionsTikTok()]);
  return (
    <div>
      <div className="mb-1 flex items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-900">TikTok — Créateurs</h1>
        <Link href="/assistant" className="text-sm text-sky-600 underline">
          Invitations à valider →
        </Link>
      </div>
      <p className="mb-6 text-sm text-slate-400">
        L&apos;assistant cherche des créateurs pour tes produits et prépare un message d&apos;invitation ({COMMISSION_PROPOSEE} %
        de commission proposée). Rien n&apos;est envoyé : tu valides dans « Assistant — À valider ».
      </p>
      <CreateursClient createurs={createurs} regions={regions} />
    </div>
  );
}
