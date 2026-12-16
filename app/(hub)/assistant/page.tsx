import { compterParStatut, listerTaches, type StatutTache } from '@/lib/agent';
import { exigerAdmin } from '@/lib/roles';
import { AssistantClient } from './AssistantClient';

const ONGLETS: { cle: string; libelle: string; statuts: StatutTache[] }[] = [
  { cle: 'a_valider', libelle: 'À valider', statuts: ['a_valider'] },
  { cle: 'valide', libelle: 'Validées', statuts: ['valide', 'fait'] },
  { cle: 'refuse', libelle: 'Refusées', statuts: ['refuse'] },
  { cle: 'erreur', libelle: 'Erreurs', statuts: ['erreur'] },
];

/** Assistant — À valider (2026-12-11) : tout ce que l'assistant prépare (invitations créateurs TikTok,
 * mails, fiches produits…) attend ici la décision du propriétaire. Rien n'est envoyé sans lui. */
export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ onglet?: string }> }) {
  await exigerAdmin();
  const sp = await searchParams;
  const onglet = ONGLETS.find((o) => o.cle === sp.onglet) ?? ONGLETS[0];
  const [taches, compteurs] = await Promise.all([listerTaches(onglet.statuts), compterParStatut()]);

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900">Assistant — À valider</h1>
      <p className="mb-6 text-sm text-slate-400">
        L&apos;assistant prépare, tu décides. Valider ne fait encore rien partir : chaque type d&apos;envoi sera
        branché séparément, avec ton accord.
      </p>
      <AssistantClient
        taches={taches}
        onglets={ONGLETS.map((o) => ({
          cle: o.cle,
          libelle: o.libelle,
          nb: o.statuts.reduce((t, s) => t + (compteurs[s] ?? 0), 0),
        }))}
        ongletActif={onglet.cle}
      />
    </div>
  );
}
