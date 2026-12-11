import Link from 'next/link';

import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Bandeau « Pilotage » de l'accueil (refonte 2026-12-11, admin) : ce que l'assistant attend de toi,
 * les mails, et l'activité TikTok des 7 derniers jours. Chaque tuile mène à sa page. Une requête
 * qui échoue affiche « — » au lieu de casser l'accueil. */
export async function BandeauPilotage() {
  const supabase = await creerClientSupabaseServeur();
  const il7j = new Date(Date.now() - 7 * 864e5).toISOString();
  const compter = async (q: PromiseLike<{ count: number | null; error: unknown }>) => {
    const r = await q;
    return r.error ? null : (r.count ?? 0);
  };
  const [aValider, inscrits, inscrits7j, cmdTikTok7j, dernierImport] = await Promise.all([
    compter(supabase.from('agent_taches').select('id', { count: 'exact', head: true }).eq('statut', 'a_valider')),
    compter(supabase.from('mail_abonnes').select('id', { count: 'exact', head: true }).is('desinscrit_le', null)),
    compter(supabase.from('mail_abonnes').select('id', { count: 'exact', head: true }).gte('cree_le', il7j)),
    compter(supabase.from('tiktok_commandes').select('order_id', { count: 'exact', head: true }).gte('cree_le', il7j)),
    supabase
      .from('tiktok_commandes')
      .select('cree_le')
      .order('cree_le', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then((r) => (r.data?.cree_le as string | undefined) ?? null),
  ]);
  const n = (v: number | null) => (v === null ? '—' : v.toLocaleString('fr-FR'));
  const fraicheur = dernierImport ? Math.round((Date.now() - new Date(dernierImport).getTime()) / 36e5) : null;

  const tuiles = [
    {
      href: '/assistant',
      icone: '🤖',
      titre: 'À valider',
      valeur: n(aValider),
      detail: aValider ? "l'assistant attend ta décision" : 'rien en attente',
      fort: !!aValider,
    },
    { href: '/tiktok-shop/analyse', icone: '🎵', titre: 'TikTok · 7 jours', valeur: n(cmdTikTok7j), detail: 'commandes importées', fort: false },
    {
      href: '/tiktok-shop/analyse',
      icone: '🔄',
      titre: 'Dernière commande importée',
      valeur: fraicheur === null ? '—' : fraicheur < 24 ? `il y a ${fraicheur} h` : `il y a ${Math.round(fraicheur / 24)} j`,
      detail: fraicheur !== null && fraicheur > 48 ? 'pense à mettre à jour' : 'import TikTok',
      fort: fraicheur !== null && fraicheur > 48,
    },
    { href: '/mails', icone: '✉️', titre: 'Inscrits mails', valeur: n(inscrits), detail: `+${n(inscrits7j)} cette semaine`, fort: false },
  ];

  return (
    <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tuiles.map((t) => (
        <Link
          key={t.titre}
          href={t.href}
          className={`group rounded-2xl border p-4 transition hover:-translate-y-0.5 hover:shadow-md ${
            t.fort ? 'border-pink-200 bg-pink-50' : 'border-slate-200 bg-white'
          }`}
        >
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <span className="text-base">{t.icone}</span>
            {t.titre}
          </p>
          <p className={`mt-1 text-2xl font-bold tabular-nums ${t.fort ? 'text-pink-700' : 'text-slate-900'}`}>{t.valeur}</p>
          <p className="text-xs text-slate-500">{t.detail}</p>
        </Link>
      ))}
    </section>
  );
}
