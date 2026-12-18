import type { SupabaseClient } from '@supabase/supabase-js';

import { convertirBrevo } from './mails-rendu';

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

/* ------------------------------------------------ copie des mails Brevo */

/** Les mails Brevo à recopier (relevés le 2026-12-18) : clé Hub → modèle Brevo. Les automatismes
 * Brevo actifs sont « Bienvenue -10% » (modèle 55) et « Panier abandonné » (46 → 48 → 50) ;
 * la demande d'avis (33) était en pause : elle est copiée éteinte. */
const MODELES_BREVO: { cle: string; brevo: number; libelle: string; quand: string; actif: boolean; sujet?: string }[] = [
  { cle: 'bienvenue', brevo: 55, libelle: 'Bienvenue -10 %', quand: "tout de suite après l'inscription au pop-up", actif: true },
  { cle: 'panier_1', brevo: 46, libelle: 'Panier abandonné 1', quand: '2 h après le panier abandonné', actif: true },
  { cle: 'panier_2', brevo: 48, libelle: 'Panier abandonné 2 (-15 %)', quand: '1 jour après le 1er, sans commande entre-temps', actif: true },
  { cle: 'panier_3', brevo: 50, libelle: 'Panier abandonné 3 (24 h)', quand: '2 jours après le 2e, sans commande entre-temps', actif: true },
  { cle: 'avis', brevo: 33, libelle: "Demande d'avis", quand: '7 jours après une commande (éteint, comme dans Brevo)', actif: false, sujet: "Qu'as-tu pensé de ta commande ?" },
];
const CAMPAGNES_BREVO = [58, 57];

async function brevoGet<T>(chemin: string): Promise<T> {
  const cle = process.env.BREVO_API_KEY;
  if (!cle) throw new Error('BREVO_API_KEY manquante sur Railway.');
  const res = await fetch(`https://api.brevo.com/v3/${chemin}`, { headers: { 'api-key': cle, accept: 'application/json' }, cache: 'no-store' });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(`Brevo ${res.status} : ${data?.message ?? 'réponse illisible'}`);
  return data;
}

/** Copie les mails et les campagnes Brevo dans le Hub. Ne remplace jamais un modèle déjà copié
 * (on a pu le modifier dans le Hub) : pour recopier, supprimer d'abord le modèle. */
export async function copierModelesBrevo(supabase: SupabaseClient) {
  const bilan = { modeles: 0, campagnes: 0, dejaLa: 0 };
  const { data: existants } = await supabase.from('mail_modeles').select('cle');
  const deja = new Set((existants ?? []).map((m) => m.cle as string));

  for (const m of MODELES_BREVO) {
    if (deja.has(m.cle)) {
      bilan.dejaLa++;
      continue;
    }
    const t = await brevoGet<{ subject: string; htmlContent: string }>(`smtp/templates/${m.brevo}`);
    const { error } = await supabase.from('mail_modeles').insert({
      cle: m.cle,
      libelle: m.libelle,
      quand: m.quand,
      sujet: m.sujet ?? convertirBrevo(t.subject),
      html: convertirBrevo(t.htmlContent),
      actif: m.actif,
      brevo_id: m.brevo,
    });
    if (error) throw new Error(`Modèle ${m.libelle} : ${error.message}`);
    bilan.modeles++;
  }
  // Les relances J+2 / J+5 du Hub n'existent pas chez Brevo : éteintes, pour faire pareil au lancement.
  for (const [cle, libelle, quand] of [
    ['relance_j2', 'Relance J+2 (best-sellers)', "2 jours après l'inscription, si pas de commande"],
    ['relance_j5', 'Relance J+5 (dernier rappel)', "5 jours après l'inscription, si pas de commande"],
  ]) {
    if (deja.has(cle)) continue;
    await supabase.from('mail_modeles').insert({ cle, libelle, quand, sujet: '(modèle du Hub)', html: '', actif: false });
  }

  const { data: campagnesLa } = await supabase.from('mail_campagnes').select('brevo_id').not('brevo_id', 'is', null);
  const dejaCampagnes = new Set((campagnesLa ?? []).map((c) => c.brevo_id as number));
  for (const id of CAMPAGNES_BREVO) {
    if (dejaCampagnes.has(id)) {
      bilan.dejaLa++;
      continue;
    }
    const c = await brevoGet<{
      name: string;
      subject: string;
      htmlContent: string;
      sentDate?: string;
      statistics?: { globalStats?: { sent?: number; delivered?: number; uniqueViews?: number; uniqueClicks?: number; unsubscriptions?: number } };
    }>(`emailCampaigns/${id}`);
    const s = c.statistics?.globalStats ?? {};
    const { error } = await supabase.from('mail_campagnes').insert({
      nom: `${c.name} (Brevo)`,
      sujet: c.subject,
      html: convertirBrevo(c.htmlContent),
      statut: 'envoyee',
      nb_cibles: s.sent ?? null,
      lancee_le: c.sentDate ?? null,
      brevo_id: id,
      brevo_stats: { envoyes: s.sent, recus: s.delivered, ouvertures: s.uniqueViews, clics: s.uniqueClicks, desinscriptions: s.unsubscriptions },
    });
    if (error) throw new Error(`Campagne ${c.name} : ${error.message}`);
    bilan.campagnes++;
  }
  return bilan;
}
