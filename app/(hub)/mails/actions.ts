'use server';

import { revalidatePath } from 'next/cache';

import { copierModelesBrevo, importerBrevoEtape } from '@/lib/brevo';
import { envoyerMail, preparerMail, traiterFile } from '@/lib/mails';
import { filtrerCible, type Cible } from '@/lib/mails-cibles';
import { exigerAdmin } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

/** Traite la file à la main (en attendant la tâche planifiée). Sans MAILS_ACTIFS=true : simulation. */
export async function traiterFileAction() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const bilan = await traiterFile(supabase);
  revalidatePath('/mails');
  return bilan;
}

/** Reprise des contacts Brevo, un paquet de 1 000 à la fois (appelée en boucle par ImportBrevo). */
export async function importerBrevoAction(offset: number) {
  await exigerAdmin();
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw new Error('Position invalide.');
  const supabase = await creerClientSupabaseServeur();
  const etape = await importerBrevoEtape(supabase, offset);
  if (etape.termine) revalidatePath('/mails');
  return etape;
}

/* ---------------------------------------------------- modèles et campagnes */

const sb = async () => {
  await exigerAdmin();
  return creerClientSupabaseServeur();
};
const verifier = <T extends { error: { message: string } | null }>(r: T, quoi: string) => {
  if (r.error) throw new Error(`${quoi} : ${r.error.message}`);
  return r;
};

export async function copierModelesBrevoAction() {
  const bilan = await copierModelesBrevo(await sb());
  revalidatePath('/mails', 'layout');
  return bilan;
}

export async function enregistrerModeleAction(cle: string, champs: { sujet?: string; html?: string; actif?: boolean }) {
  const supabase = await sb();
  const r = verifier(await supabase.from('mail_modeles').update({ ...champs, maj_le: new Date().toISOString() }).eq('cle', cle).select('cle'), 'Modèle');
  if (!r.data?.length) throw new Error('Modèle introuvable.');
  revalidatePath('/mails', 'layout');
}

export async function creerCampagneAction(depuis: { campagne?: string; modele?: string }) {
  const supabase = await sb();
  let base = { nom: 'Nouvelle campagne', sujet: '', html: '' };
  if (depuis.campagne) {
    const { data } = await supabase.from('mail_campagnes').select('nom, sujet, html').eq('id', depuis.campagne).single();
    if (data) base = { nom: `Copie de ${data.nom.replace(/ \(Brevo\)$/, '')}`, sujet: data.sujet, html: data.html };
  } else if (depuis.modele) {
    const { data } = await supabase.from('mail_modeles').select('libelle, sujet, html').eq('cle', depuis.modele).single();
    if (data) base = { nom: data.libelle, sujet: data.sujet, html: data.html };
  }
  const { data: u } = await supabase.auth.getUser();
  const r = verifier(await supabase.from('mail_campagnes').insert({ ...base, cree_par: u.user?.id ?? null }).select('id').single(), 'Campagne');
  revalidatePath('/mails/campagnes');
  return r.data!.id as string;
}

export async function enregistrerCampagneAction(id: string, champs: { nom: string; sujet: string; html: string; cible: Cible }) {
  const supabase = await sb();
  const r = verifier(
    await supabase.from('mail_campagnes').update(champs).eq('id', id).in('statut', ['brouillon', 'programmee']).select('id'),
    'Campagne',
  );
  if (!r.data?.length) throw new Error('Campagne déjà partie : elle ne peut plus être modifiée.');
  revalidatePath('/mails/campagnes', 'layout');
}

export async function compterCibleAction(cible: Cible) {
  const supabase = await sb();
  const { count, error } = await filtrerCible(supabase.from('mail_abonnes').select('id', { count: 'exact', head: true }), cible);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Envoi d'essai à une adresse (pas besoin d'être abonné). En simulation, rien ne part. */
export async function envoyerTestAction(adresse: string, contenu: { sujet: string; html: string }) {
  await exigerAdmin();
  const a = adresse.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(a)) throw new Error('Adresse invalide.');
  const mail = preparerMail('test', a, 'Léa', '00000000-0000-0000-0000-000000000000', {
    def: { sujet: `[TEST] ${contenu.sujet}`, html: contenu.html },
    donnees: {
      panier_url: 'https://pimp-it.store/cart',
      articles: [
        { nom: "Pin's pour Clogs - Exemple", prix: '2,00', image: 'https://cdn.shopify.com/s/files/1/0575/8284/6117/files/Dollars_Verts_Money.png', url: 'https://pimp-it.store' },
      ],
    },
  });
  const r = await envoyerMail(mail);
  return r.simule ? "Simulation : l'envoi réel n'est pas encore activé, rien n'est parti." : `Envoyé à ${a} ✅`;
}

/** Met en file un mail par abonné de la cible (envoi dès que possible, ou à la date choisie). */
export async function lancerCampagneAction(id: string, quand: string | null) {
  const supabase = await sb();
  const { data: c } = await supabase.from('mail_campagnes').select('id, sujet, html, cible, statut').eq('id', id).single();
  if (!c) throw new Error('Campagne introuvable.');
  if (c.statut !== 'brouillon') throw new Error('Cette campagne est déjà lancée.');
  if (!c.sujet.trim() || !c.html.trim()) throw new Error('Il manque le sujet ou le contenu.');
  if (!c.html.includes('{{desinscription}}')) throw new Error('Le mail doit contenir le lien de désinscription {{desinscription}}.');
  const date = quand ? new Date(quand) : new Date();
  if (Number.isNaN(date.getTime())) throw new Error('Date invalide.');

  // Bloque la campagne tout de suite pour éviter un double lancement.
  const bloque = verifier(
    await supabase.from('mail_campagnes').update({ statut: 'en_cours', lancee_le: new Date().toISOString(), programmee_pour: date.toISOString() }).eq('id', id).eq('statut', 'brouillon').select('id'),
    'Lancement',
  );
  if (!bloque.data?.length) throw new Error('Cette campagne est déjà lancée.');

  let total = 0;
  for (let page = 0; page < 200; page++) {
    const { data: abonnes, error } = await filtrerCible(supabase.from('mail_abonnes').select('id, email'), c.cible as Cible)
      .order('id')
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    if (!abonnes?.length) break;
    verifier(
      await supabase.from('mail_envois').upsert(
        abonnes.map((a) => ({
          abonne_id: a.id,
          email: a.email,
          modele: 'campagne',
          campagne: id,
          planifie_pour: date.toISOString(),
          cle_unique: `campagne:${id}:${a.id}`,
        })),
        { onConflict: 'cle_unique', ignoreDuplicates: true },
      ),
      'Mise en file',
    );
    total += abonnes.length;
    if (abonnes.length < 1000) break;
  }
  await supabase.from('mail_campagnes').update({ nb_cibles: total, statut: date > new Date() ? 'programmee' : 'en_cours' }).eq('id', id).select('id');
  revalidatePath('/mails', 'layout');
  return total;
}

/** Arrête une campagne : les mails pas encore partis sont annulés. */
export async function annulerCampagneAction(id: string) {
  const supabase = await sb();
  verifier(await supabase.from('mail_campagnes').update({ statut: 'annulee' }).eq('id', id).in('statut', ['programmee', 'en_cours']).select('id'), 'Annulation');
  verifier(
    await supabase.from('mail_envois').update({ statut: 'annule', erreur: 'campagne annulée' }).eq('campagne', id).eq('statut', 'planifie').select('id'),
    'Annulation',
  );
  revalidatePath('/mails', 'layout');
}

export async function supprimerCampagneAction(id: string) {
  const supabase = await sb();
  const r = verifier(await supabase.from('mail_campagnes').delete().eq('id', id).eq('statut', 'brouillon').select('id'), 'Suppression');
  if (!r.data?.length) throw new Error('Seul un brouillon peut être supprimé.');
  revalidatePath('/mails/campagnes');
}
