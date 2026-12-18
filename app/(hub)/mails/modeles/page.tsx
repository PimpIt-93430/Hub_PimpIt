import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { ModelesClient } from './ModelesClient';

/** Mails automatiques (2026-12-18) : bienvenue et paniers abandonnés copiés de Brevo, à allumer,
 * éteindre ou retoucher. Les chiffres viennent de la file d'envoi (mail_envois). */
export default async function ModelesPage() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data: modeles } = await supabase.from('mail_modeles').select('cle, libelle, quand, sujet, html, actif, brevo_id, maj_le').order('cle');
  const chiffres = await Promise.all(
    (modeles ?? []).map(async (m) => {
      const n = (statut: string) =>
        supabase
          .from('mail_envois')
          .select('id', { count: 'exact', head: true })
          .eq('modele', m.cle)
          .eq('statut', statut)
          .then((r) => r.count ?? 0);
      const [planifies, envoyes, simules, annules] = await Promise.all([n('planifie'), n('envoye'), n('simule'), n('annule')]);
      return { cle: m.cle as string, planifies, envoyes, simules, annules };
    }),
  );
  if (!modeles?.length) {
    return <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">Les mails Brevo ne sont pas encore copiés : bouton « Copier les mails Brevo » dans la Vue d’ensemble.</p>;
  }
  return <ModelesClient modeles={modeles} chiffres={chiffres} />;
}
