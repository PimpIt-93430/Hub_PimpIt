'use server';

import { revalidatePath, revalidateTag } from 'next/cache';

import type { TypeObjet } from '@/lib/meta-conseils';
import { lireObjetMeta, modifierObjetMeta, TAG_META, type StatutMeta } from '@/lib/meta-pubs';
import { determinerRoleHub, exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Tâches quotidiennes > Optimiser les pubs Meta (2026-12-18) : chaque changement est relu chez
 * Meta juste avant (la valeur « avant » de l'historique est la vraie), envoyé, puis noté dans
 * meta_pub_historique pour pouvoir l'annuler. */

export type Changement = {
  objetId: string;
  objetType: TypeObjet;
  objetNom: string;
  champ: 'budget' | 'statut';
  /** Budget en centimes, ou ACTIVE / PAUSED. */
  apres: string;
  raison: string;
};

export type ResultatChangement = { objetId: string; objetNom: string; ok: boolean; message: string };

/** Garde-fou : pas plus de 300 € par jour sur un seul objet depuis le Hub. */
const BUDGET_MAX_CENTIMES = 30_000;
const TYPES: TypeObjet[] = ['campagne', 'ensemble', 'pub'];

function verifier(c: Changement): string | null {
  if (!/^\d{5,25}$/.test(c.objetId)) return 'identifiant Meta invalide';
  if (!TYPES.includes(c.objetType)) return 'type invalide';
  if (c.champ === 'budget') {
    const n = Number(c.apres);
    if (c.objetType === 'pub') return 'une pub n’a pas de budget';
    if (!Number.isInteger(n) || n < 100) return 'budget minimum 1 €';
    if (n > BUDGET_MAX_CENTIMES) return `budget maximum ${BUDGET_MAX_CENTIMES / 100} € par jour depuis le Hub`;
    return null;
  }
  if (c.champ === 'statut') return c.apres === 'ACTIVE' || c.apres === 'PAUSED' ? null : 'statut invalide';
  return 'champ invalide';
}

const texte = (champ: string, v: string | null) => (v == null ? '—' : champ === 'budget' ? `${Number(v) / 100} €/j` : v === 'ACTIVE' ? 'active' : 'en pause');

async function profilId() {
  const { profilReel, profil } = await determinerRoleHub();
  return profilReel?.id ?? profil?.id ?? null;
}

function rafraichir() {
  revalidateTag(TAG_META);
  revalidatePath('/pubs-meta');
  revalidatePath('/pubs-meta/optimiser');
}

export async function appliquerChangementsAction(changements: Changement[]): Promise<ResultatChangement[]> {
  await exigerAdmin();
  if (!Array.isArray(changements) || changements.length === 0) return [];
  if (changements.length > 50) throw new Error('Trop de changements d’un coup (50 maximum).');
  const supabase = await creerClientSupabaseServeur();
  const faitPar = await profilId();
  const resultats: ResultatChangement[] = [];

  for (const c of changements) {
    const nom = String(c.objetNom ?? '').slice(0, 300);
    const erreur = verifier(c);
    if (erreur) {
      resultats.push({ objetId: c.objetId, objetNom: nom, ok: false, message: erreur });
      continue;
    }
    try {
      const actuel = await lireObjetMeta(c.objetId);
      const avant = c.champ === 'budget' ? (actuel.budgetCentimes == null ? null : String(actuel.budgetCentimes)) : actuel.statut;
      if (c.champ === 'budget' && avant == null) throw new Error('le budget n’est pas réglé à ce niveau chez Meta');
      if (avant === c.apres) {
        resultats.push({ objetId: c.objetId, objetNom: nom, ok: true, message: 'déjà à cette valeur' });
        continue;
      }
      await modifierObjetMeta(c.objetId, c.champ === 'budget' ? { budgetCentimes: Number(c.apres) } : { statut: c.apres as StatutMeta });
      await supabase.from('meta_pub_historique').insert({
        objet_id: c.objetId,
        objet_type: c.objetType,
        objet_nom: nom,
        champ: c.champ,
        avant,
        apres: c.apres,
        raison: String(c.raison ?? '').slice(0, 500) || 'à la main',
        fait_par: faitPar,
      });
      resultats.push({ objetId: c.objetId, objetNom: nom, ok: true, message: `${texte(c.champ, avant)} → ${texte(c.champ, c.apres)}` });
    } catch (e) {
      resultats.push({ objetId: c.objetId, objetNom: nom, ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  }
  rafraichir();
  return resultats;
}

export async function annulerChangementAction(id: string): Promise<ResultatChangement> {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const { data: ligne, error } = await supabase
    .from('meta_pub_historique')
    .select('id, objet_id, objet_type, objet_nom, champ, avant, apres, fait_le, annule_le')
    .eq('id', id)
    .maybeSingle();
  if (error || !ligne) throw new Error('Changement introuvable.');
  if (ligne.annule_le) throw new Error('Ce changement a déjà été annulé.');
  if (ligne.avant == null) throw new Error('Pas de valeur d’avant : impossible d’annuler.');

  const [resultat] = await appliquerChangementsAction([
    {
      objetId: ligne.objet_id,
      objetType: ligne.objet_type,
      objetNom: ligne.objet_nom,
      champ: ligne.champ,
      apres: ligne.avant,
      raison: `Annulation du changement du ${new Date(ligne.fait_le).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}`,
    },
  ]);
  if (resultat?.ok) {
    const { data: maj } = await supabase.from('meta_pub_historique').update({ annule_le: new Date().toISOString() }).eq('id', id).select('id');
    if (!maj?.length) resultat.message += ' (annulé chez Meta, mais l’historique n’a pas pu être mis à jour)';
  }
  rafraichir();
  return resultat;
}

export async function enregistrerReglagesAction(formData: FormData): Promise<void> {
  await exigerAdmin();
  const lire = (cle: string, min: number, max: number) => {
    const n = Number(String(formData.get(cle) ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Valeur invalide pour ${cle}.`);
    return n;
  };
  const roasBas = lire('roas_bas', 0.1, 20);
  const roasHaut = lire('roas_haut', 0.1, 50);
  if (roasHaut <= roasBas) throw new Error('Le seuil haut doit être au-dessus du seuil bas.');
  const supabase = await creerClientSupabaseServeur();
  const { data, error } = await supabase
    .from('meta_pub_reglages')
    .upsert({
      id: true,
      roas_bas: roasBas,
      roas_haut: roasHaut,
      pas_pct: Math.round(lire('pas_pct', 5, 50)),
      depense_min_pause: lire('depense_min_pause', 5, 500),
      mis_a_jour_le: new Date().toISOString(),
    })
    .select('id');
  if (error || !data?.length) throw new Error(`Réglages non enregistrés${error ? ` : ${error.message}` : ''}.`);
  revalidatePath('/pubs-meta');
  revalidatePath('/pubs-meta/optimiser');
}
