/** Types et libellés de l'assistant, utilisables côté navigateur (lib/agent.ts est serveur). */

export type StatutTache = 'brouillon' | 'a_valider' | 'valide' | 'refuse' | 'fait' | 'erreur';

export type TacheAgent = {
  id: string;
  type: string;
  titre: string;
  resume: string | null;
  contenu: Record<string, unknown>;
  statut: StatutTache;
  priorite: number;
  source: string | null;
  cle_unique: string | null;
  note: string | null;
  cree_le: string;
  decide_le: string | null;
  fait_le: string | null;
};

export type NouvelleTache = {
  type: string;
  titre: string;
  resume?: string;
  contenu?: Record<string, unknown>;
  priorite?: number;
  source?: string;
  /** Même clé = même proposition : elle n'est pas recréée (ex. `createur:FR:123`). */
  cle_unique?: string;
};

/** Libellés lisibles des types de tâches (affichés dans le Hub). */
export const TYPES_TACHES: Record<string, { libelle: string; icone: string }> = {
  invitation_createur: { libelle: 'Invitation créateur TikTok', icone: '🤝' },
  mail: { libelle: 'Mail', icone: '✉️' },
  fiche_produit: { libelle: 'Fiche produit', icone: '🏷️' },
  idee: { libelle: 'Idée', icone: '💡' },
};
