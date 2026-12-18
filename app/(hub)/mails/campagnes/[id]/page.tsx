import { notFound } from 'next/navigation';

import { mailsActifs } from '@/lib/mails';
import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { CampagneClient } from './CampagneClient';

export default async function CampagnePage({ params }: { params: Promise<{ id: string }> }) {
  await exigerAdmin();
  const { id } = await params;
  const supabase = await creerClientSupabaseServeur();
  const { data: c } = await supabase
    .from('mail_campagnes')
    .select('id, nom, sujet, html, cible, statut, nb_cibles, programmee_pour, lancee_le, brevo_stats')
    .eq('id', id)
    .maybeSingle();
  if (!c) notFound();
  const n = (statut: string) =>
    supabase
      .from('mail_envois')
      .select('id', { count: 'exact', head: true })
      .eq('campagne', id)
      .eq('statut', statut)
      .then((r) => r.count ?? 0);
  const [planifies, envoyes, simules, annules, erreurs] = await Promise.all([n('planifie'), n('envoye'), n('simule'), n('annule'), n('erreur')]);
  return <CampagneClient campagne={c} chiffres={{ planifies, envoyes, simules, annules, erreurs }} envoiActif={mailsActifs()} />;
}
