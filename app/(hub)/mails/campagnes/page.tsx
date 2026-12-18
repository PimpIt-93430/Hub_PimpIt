import Link from 'next/link';

import { decrireCible, type Cible } from '@/lib/mails-cibles';
import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { NouvelleCampagne } from './NouvelleCampagne';
import { STATUTS } from './statuts';


/** Campagnes mail (2026-12-18) : remplace les campagnes Brevo. Les deux campagnes Brevo envoyées
 * sont recopiées (avec leurs chiffres) pour servir de base aux suivantes. */
export default async function CampagnesPage() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data: campagnes } = await supabase
    .from('mail_campagnes')
    .select('id, nom, sujet, statut, cible, nb_cibles, programmee_pour, lancee_le, brevo_stats, cree_le')
    .order('cree_le', { ascending: false });
  const { data: modeles } = await supabase.from('mail_modeles').select('cle, libelle').neq('html', '');
  const date = (s: string | null) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

  return (
    <div className="flex flex-col gap-4">
      <NouvelleCampagne campagnes={(campagnes ?? []).map((c) => ({ id: c.id, nom: c.nom }))} modeles={modeles ?? []} />
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2">Campagne</th>
              <th>Statut</th>
              <th>Cible</th>
              <th className="text-right">Destinataires</th>
              <th className="text-right">Ouvertures</th>
              <th className="px-4 text-right">Date</th>
            </tr>
          </thead>
          <tbody>
            {(campagnes ?? []).map((c) => {
              const [lib, coul] = STATUTS[c.statut] ?? [c.statut, ''];
              const s = c.brevo_stats as { envoyes?: number; ouvertures?: number; clics?: number } | null;
              return (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5">
                    <Link href={`/mails/campagnes/${c.id}`} className="font-semibold text-slate-800 hover:text-pink-700">
                      {c.nom}
                    </Link>
                    <p className="text-xs text-slate-400">{c.sujet}</p>
                  </td>
                  <td>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${coul}`}>{lib}</span>
                  </td>
                  <td className="text-xs text-slate-500">{c.brevo_stats ? 'Brevo' : decrireCible(c.cible as Cible)}</td>
                  <td className="text-right tabular-nums">{c.nb_cibles?.toLocaleString('fr-FR') ?? '—'}</td>
                  <td className="text-right tabular-nums text-slate-500">
                    {s?.envoyes && s.ouvertures != null ? `${Math.round((s.ouvertures / s.envoyes) * 100)} % · ${s.clics ?? 0} clics` : '—'}
                  </td>
                  <td className="px-4 text-right text-xs text-slate-500">{date(c.lancee_le ?? c.programmee_pour ?? c.cree_le)}</td>
                </tr>
              );
            })}
            {!campagnes?.length && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                  Aucune campagne. Copie d’abord les mails Brevo (Vue d’ensemble), ou crée une campagne.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
