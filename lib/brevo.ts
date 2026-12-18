import type { SupabaseClient } from '@supabase/supabase-js';

/** Reprise des contacts Brevo (2026-12-18) : lit les contacts par paquets de 1 000 avec la clé
 * BREVO_API_KEY (variable Railway) et les copie dans mail_abonnes, sans rien envoyer. Un contact
 * bloqué chez Brevo (emailBlacklisted : désinscrit, ou client Shopify qui n'a jamais accepté les
 * mails) est copié avec desinscrit_le rempli, pour qu'il ne reçoive aucune campagne. Une
 * désinscription faite dans le Hub n'est jamais effacée par un nouvel import. */

const TAILLE = 1000;

type ContactBrevo = {
  id: number;
  email?: string;
  emailBlacklisted: boolean;
  createdAt: string;
  modifiedAt: string;
  listIds?: number[];
  attributes?: Record<string, unknown>;
};

export const brevoConfigure = () => !!process.env.BREVO_API_KEY;

export type EtapeImport = { offset: number; total: number; autorises: number; bloques: number; termine: boolean };

const texte = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const nombre = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function tagsDe(a: Record<string, unknown>): string[] {
  const t = a.SHOPIFY_CUSTOMER_TAGS ?? a.TAGS;
  if (Array.isArray(t)) return t.map(String).filter(Boolean).slice(0, 50);
  if (typeof t === 'string') return t.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
  return [];
}

export async function importerBrevoEtape(supabase: SupabaseClient, offset: number): Promise<EtapeImport> {
  const cle = process.env.BREVO_API_KEY;
  if (!cle) throw new Error('BREVO_API_KEY manquante sur Railway.');
  const res = await fetch(`https://api.brevo.com/v3/contacts?limit=${TAILLE}&offset=${offset}&sort=asc`, {
    headers: { 'api-key': cle, accept: 'application/json' },
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => null)) as { contacts?: ContactBrevo[]; count?: number; message?: string } | null;
  if (!res.ok || !data) throw new Error(`Brevo ${res.status} : ${data?.message ?? 'réponse illisible'}`);
  const contacts = (data.contacts ?? []).filter((c) => c.email && c.email.includes('@'));
  const maintenant = new Date().toISOString();

  const ligne = (c: ContactBrevo) => {
    const a = c.attributes ?? {};
    return {
      email: c.email!.trim().toLowerCase(),
      prenom: texte(a.FIRSTNAME),
      nom: texte(a.LASTNAME),
      pays: texte(a.COUNTRY_CODE)?.toUpperCase() ?? null,
      ville: texte(a.CITY),
      langue: (texte(a.LOCALE) ?? 'fr').slice(0, 2).toLowerCase(),
      nb_commandes: nombre(a.ORDER_COUNT),
      total_depense: nombre(a.TOTAL_SPENT),
      tags: tagsDe(a),
      brevo_id: c.id,
      brevo_listes: c.listIds ?? [],
      source: 'brevo',
      consentement_le: c.createdAt,
      consentement_texte: 'Repris de Brevo le 2026-12-18 (contact autorisé chez Brevo)',
      importe_le: maintenant,
    };
  };

  // Deux envois séparés : chacun avec les mêmes colonnes, pour que l'upsert ne mette à jour que
  // ce qui est fourni (les autorisés ne touchent jamais à desinscrit_le).
  const autorises = contacts.filter((c) => !c.emailBlacklisted).map(ligne);
  const bloques = contacts
    .filter((c) => c.emailBlacklisted)
    .map((c) => ({ ...ligne(c), consentement_texte: 'Repris de Brevo le 2026-12-18 (bloqué chez Brevo : aucun mail)', desinscrit_le: c.modifiedAt }));

  for (const lot of [autorises, bloques]) {
    // Une adresse peut apparaître deux fois dans un paquet : on garde la dernière.
    const unique = [...new Map(lot.map((l) => [l.email, l])).values()];
    if (!unique.length) continue;
    const { error } = await supabase.from('mail_abonnes').upsert(unique, { onConflict: 'email' });
    if (error) throw new Error(`Enregistrement des contacts : ${error.message}`);
  }

  const total = data.count ?? 0;
  const suivant = offset + TAILLE;
  return { offset: suivant, total, autorises: autorises.length, bloques: bloques.length, termine: contacts.length === 0 || suivant >= total };
}
