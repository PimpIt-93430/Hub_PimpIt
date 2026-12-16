import { createClient } from '@supabase/supabase-js';

import { avecClient } from './robot-contexte';

/** Compte « robot » pour les tâches planifiées (2026-12-11). Le Hub n'utilise jamais la clé service
 * (cf. server.ts) : la tâche se connecte avec un vrai compte admin dédié (ROBOT_EMAIL /
 * ROBOT_MOT_DE_PASSE sur Railway, compte créé par le propriétaire avec le rôle admin) et la RLS
 * is_admin() s'applique comme pour une personne. Tout le code qui appelle
 * creerClientSupabaseServeur() pendant `fn` utilise ce compte. */
export async function enTantQueRobot<T>(fn: () => Promise<T>): Promise<T> {
  const email = process.env.ROBOT_EMAIL;
  const motDePasse = process.env.ROBOT_MOT_DE_PASSE;
  if (!email || !motDePasse) throw new Error('ROBOT_EMAIL / ROBOT_MOT_DE_PASSE manquants sur Railway.');
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: motDePasse });
  if (error) throw new Error(`Connexion du robot impossible : ${error.message}`);
  try {
    return await avecClient(client, fn);
  } finally {
    await client.auth.signOut().catch(() => {});
  }
}
