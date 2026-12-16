import { AsyncLocalStorage } from 'node:async_hooks';

import type { SupabaseClient } from '@supabase/supabase-js';

/** Client Supabase « robot » actif pendant une tâche planifiée (fichier séparé pour éviter une
 * dépendance circulaire avec server.ts). */
const contexte = new AsyncLocalStorage<SupabaseClient>();

export const clientRobotCourant = () => contexte.getStore() ?? null;

export function avecClient<T>(client: SupabaseClient, fn: () => Promise<T>): Promise<T> {
  return contexte.run(client, fn);
}
