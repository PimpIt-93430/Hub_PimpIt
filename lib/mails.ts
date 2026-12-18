import { createHash, createHmac } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { remplir, texteDe, type ArticleMail } from './mails-rendu';

/** Mails maison — remplace Brevo (2026-12-11 ; migrations 0152-0153).
 *
 * Interrupteurs (variables Railway) :
 * - MAILS_ACTIFS=true        → envoi réel. Absent ou autre valeur : SIMULATION (on enregistre, rien ne part).
 * - MAILS_FOURNISSEUR        → 'ses' (Amazon SES, choisi pour ~100 000 mails) ou 'resend'.
 * - MAILS_EXPEDITEUR         → ex. « Pimp-It <hello@pimpitstore.com> » (domaine vérifié chez le fournisseur).
 * - MAILS_PLAFOND_JOUR       → montée en charge : nombre max de mails par jour (défaut 200).
 * - MAILS_CODE_BIENVENUE     → code promo du mail de bienvenue (vide = mail sans code).
 * - SES : AWS_SES_REGION (défaut eu-west-3 = Paris), AWS_SES_ACCESS_KEY_ID, AWS_SES_SECRET_ACCESS_KEY.
 * - Resend : RESEND_API_KEY.
 * - HUB_URL_PUBLIQUE         → pour le lien de désinscription (défaut : l'URL Railway du Hub).
 */

const HUB = process.env.HUB_URL_PUBLIQUE ?? 'https://pimp-it-hub-production.up.railway.app';
const BOUTIQUE = 'https://pimp-it.store';

export const mailsActifs = () => process.env.MAILS_ACTIFS === 'true';
export const fournisseur = () => (process.env.MAILS_FOURNISSEUR === 'resend' ? 'resend' : 'ses');
export const plafondJour = () => Math.max(1, Number(process.env.MAILS_PLAFOND_JOUR) || 200);

export type MailPret = { a: string; sujet: string; html: string; texte: string; lienDesinscription: string; lienUnClic: string };

/* ------------------------------------------------------------------ modèles */

type Contexte = { prenom: string | null; lienDesinscription: string; code: string | null };

function gabarit(titre: string, corps: string, ctx: Contexte) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f6f6f6;font-family:Arial,Helvetica,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden">
<tr><td style="background:#111;padding:20px;text-align:center"><a href="${BOUTIQUE}" style="color:#fff;font-size:22px;font-weight:bold;text-decoration:none;letter-spacing:1px">PIMP-IT</a></td></tr>
<tr><td style="padding:28px 24px"><h1 style="margin:0 0 16px;font-size:22px">${titre}</h1>${corps}</td></tr>
<tr><td style="padding:16px 24px;font-size:11px;color:#888;text-align:center;border-top:1px solid #eee">
Tu reçois ce mail car tu t'es inscrit(e) sur pimp-it.store.<br>
<a href="${ctx.lienDesinscription}" style="color:#888">Se désinscrire</a></td></tr>
</table></td></tr></table></body></html>`;
}

const bouton = (texte: string, lien: string) =>
  `<p style="text-align:center;margin:24px 0"><a href="${lien}" style="background:#ec4899;color:#fff;padding:14px 28px;border-radius:999px;text-decoration:none;font-weight:bold">${texte}</a></p>`;

export const MODELES: Record<string, { libelle: string; quand: string; fabriquer: (c: Contexte) => { sujet: string; html: string; texte: string } }> = {
  bienvenue: {
    libelle: 'Bienvenue',
    quand: "tout de suite après l'inscription",
    fabriquer: (c) => {
      const salut = c.prenom ? `Salut ${c.prenom} !` : 'Bienvenue chez Pimp-It !';
      const offre = c.code
        ? `<p style="font-size:15px">Voici ton code pour ta première commande :</p><p style="text-align:center;font-size:26px;font-weight:bold;letter-spacing:3px;border:2px dashed #ec4899;border-radius:12px;padding:12px">${c.code}</p>`
        : '';
      return {
        sujet: c.code ? `${c.prenom ? c.prenom + ', ton' : 'Ton'} code de bienvenue 🎁` : 'Bienvenue chez Pimp-It 🎉',
        html: gabarit(
          salut,
          `<p style="font-size:15px;line-height:1.5">Merci de nous rejoindre ! Pimp-It, ce sont des milliers de pin's pour personnaliser tes Crocs et tes Clogs : pays, lettres, chiffres, rap, foot…</p>${offre}${bouton('Je découvre les pin\'s', BOUTIQUE)}`,
          c,
        ),
        texte: `${salut}\nMerci de nous rejoindre !${c.code ? `\nTon code pour ta première commande : ${c.code}` : ''}\n${BOUTIQUE}\n\nSe désinscrire : ${c.lienDesinscription}`,
      };
    },
  },
  relance_j2: {
    libelle: 'Relance J+2 (best-sellers)',
    quand: "2 jours après l'inscription, si pas de commande",
    fabriquer: (c) => ({
      sujet: 'Les pin\'s que tout le monde s\'arrache 🔥',
      html: gabarit(
        'Nos best-sellers du moment',
        `<p style="font-size:15px;line-height:1.5">${c.prenom ? c.prenom + ', t' : 'T'}u hésites encore ? Les packs pays, Jul, les lettres pour écrire ton prénom… ce sont nos pin's les plus commandés.</p>${c.code ? `<p style="font-size:15px">Ton code <b>${c.code}</b> est toujours valable.</p>` : ''}${bouton('Voir les best-sellers', BOUTIQUE)}`,
        c,
      ),
      texte: `Nos best-sellers du moment : ${BOUTIQUE}${c.code ? `\nTon code ${c.code} est toujours valable.` : ''}\n\nSe désinscrire : ${c.lienDesinscription}`,
    }),
  },
  relance_j5: {
    libelle: 'Relance J+5 (dernier rappel)',
    quand: "5 jours après l'inscription, si pas de commande",
    fabriquer: (c) => ({
      sujet: c.code ? 'Ton code expire bientôt ⏳' : 'On t\'a gardé une place ⏳',
      html: gabarit(
        'Dernier rappel',
        `<p style="font-size:15px;line-height:1.5">${c.code ? `Ton code <b>${c.code}</b> expire bientôt. ` : ''}Livraison rapide en France, et des milliers de pin's pour faire de tes Crocs une pièce unique.</p>${bouton('Je commande', BOUTIQUE)}`,
        c,
      ),
      texte: `Dernier rappel${c.code ? ` : ton code ${c.code} expire bientôt` : ''}.\n${BOUTIQUE}\n\nSe désinscrire : ${c.lienDesinscription}`,
    }),
  },
};

export const lienDesinscription = (jeton: string) => `${HUB}/desinscription?jeton=${jeton}`;
/** Adresse de l'en-tête List-Unsubscribe (POST en un clic, cf. app/api/mails/desinscription). */
const lienUnClic = (jeton: string) => `${HUB}/api/mails/desinscription?jeton=${jeton}`;

export type DefModele = { sujet: string; html: string };
export type DonneesEnvoi = { panier_url?: string; articles?: ArticleMail[]; depuis?: string } | null;

/** Prépare un mail. `def` = modèle enregistré dans le Hub (mail_modeles, ou campagne) ; sans lui
 * (ou s'il est vide), on prend le modèle écrit dans le code (MODELES). */
export function preparerMail(
  modele: string,
  a: string,
  prenom: string | null,
  jeton: string,
  opts: { def?: DefModele | null; donnees?: DonneesEnvoi } = {},
): MailPret {
  const lien = lienDesinscription(jeton);
  const code = process.env.MAILS_CODE_BIENVENUE || null;
  if (opts.def?.html) {
    const v = { prenom: prenom ?? '', desinscription: lien, code: code ?? '', panier_url: opts.donnees?.panier_url ?? BOUTIQUE, boutique: BOUTIQUE };
    const html = remplir(opts.def.html, v, opts.donnees?.articles ?? []);
    const sujet = remplir(opts.def.sujet, v, [], false).replace(/\s+/g, ' ').trim();
    return { a, sujet, html, texte: texteDe(html), lienDesinscription: lien, lienUnClic: lienUnClic(jeton) };
  }
  const m = MODELES[modele];
  if (!m) throw new Error(`Modèle de mail inconnu : ${modele}`);
  const r = m.fabriquer({ prenom, lienDesinscription: lien, code });
  return { a, ...r, lienDesinscription: lien, lienUnClic: lienUnClic(jeton) };
}

/* ------------------------------------------------------------- fournisseurs */

function expediteur() {
  const e = process.env.MAILS_EXPEDITEUR;
  if (!e) throw new Error('MAILS_EXPEDITEUR manquant (ex. « Pimp-It <hello@pimpitstore.com> »).');
  return e;
}

/** En-têtes de désinscription en un clic (exigés par Gmail/Yahoo pour les envois en nombre). */
const enTetesDesinscription = (lien: string) => [
  { Name: 'List-Unsubscribe', Value: `<${lien}>` },
  { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
];

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const hmac = (k: Buffer | string, s: string) => createHmac('sha256', k).update(s).digest();

/** Amazon SES v2 (SendEmail), signature AWS SigV4 faite à la main pour éviter une dépendance. */
async function envoyerSES(m: MailPret): Promise<string> {
  const region = process.env.AWS_SES_REGION || 'eu-west-3';
  const cle = process.env.AWS_SES_ACCESS_KEY_ID;
  const secret = process.env.AWS_SES_SECRET_ACCESS_KEY;
  if (!cle || !secret) throw new Error('Clés AWS SES manquantes (AWS_SES_ACCESS_KEY_ID / AWS_SES_SECRET_ACCESS_KEY).');
  const hote = `email.${region}.amazonaws.com`;
  const chemin = '/v2/email/outbound-emails';
  const corps = JSON.stringify({
    FromEmailAddress: expediteur(),
    Destination: { ToAddresses: [m.a] },
    Content: {
      Simple: {
        Subject: { Data: m.sujet, Charset: 'UTF-8' },
        Body: { Html: { Data: m.html, Charset: 'UTF-8' }, Text: { Data: m.texte, Charset: 'UTF-8' } },
        Headers: enTetesDesinscription(m.lienUnClic),
      },
    },
  });
  const maintenant = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const jour = maintenant.slice(0, 8);
  const enTetesSignes = 'content-type;host;x-amz-date';
  const requeteCanonique = ['POST', chemin, '', `content-type:application/json\nhost:${hote}\nx-amz-date:${maintenant}\n`, enTetesSignes, sha256(corps)].join('\n');
  const portee = `${jour}/${region}/ses/aws4_request`;
  const aSigner = ['AWS4-HMAC-SHA256', maintenant, portee, sha256(requeteCanonique)].join('\n');
  const cleSignature = hmac(hmac(hmac(hmac(`AWS4${secret}`, jour), region), 'ses'), 'aws4_request');
  const signature = createHmac('sha256', cleSignature).update(aSigner).digest('hex');
  const res = await fetch(`https://${hote}${chemin}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-amz-date': maintenant,
      authorization: `AWS4-HMAC-SHA256 Credential=${cle}/${portee}, SignedHeaders=${enTetesSignes}, Signature=${signature}`,
    },
    body: corps,
  });
  const json = (await res.json().catch(() => ({}))) as { MessageId?: string; message?: string };
  if (!res.ok) throw new Error(`SES ${res.status} : ${json.message ?? res.statusText}`);
  return json.MessageId ?? '';
}

async function envoyerResend(m: MailPret): Promise<string> {
  const cle = process.env.RESEND_API_KEY;
  if (!cle) throw new Error('RESEND_API_KEY manquante.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${cle}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: expediteur(),
      to: [m.a],
      subject: m.sujet,
      html: m.html,
      text: m.texte,
      headers: Object.fromEntries(enTetesDesinscription(m.lienUnClic).map((h) => [h.Name, h.Value])),
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok) throw new Error(`Resend ${res.status} : ${json.message ?? res.statusText}`);
  return json.id ?? '';
}

/** Envoie (ou simule) un mail. Renvoie le fournisseur utilisé et l'identifiant du message. */
export async function envoyerMail(m: MailPret): Promise<{ fournisseur: string; id: string; simule: boolean }> {
  if (!mailsActifs()) return { fournisseur: 'simulation', id: '', simule: true };
  const f = fournisseur();
  const id = f === 'resend' ? await envoyerResend(m) : await envoyerSES(m);
  return { fournisseur: f, id, simule: false };
}

/* ----------------------------------------------------------------- la file */

/** Traite les mails dont l'heure est venue, dans la limite du plafond du jour (montée en charge)
 * et d'un lot par passage (MAILS_LOT, défaut 200 ; budget de 4 min).
 * - Un mail dont le modèle est éteint dans le Hub (mail_modeles.actif = false) est annulé.
 * - Une relance de bienvenue est annulée si l'inscrit a commandé depuis son inscription ; un mail
 *   « panier abandonné » si la personne a commandé depuis son panier (hub_commandes_shopify_cache).
 * - Une campagne annulée annule ses mails pas encore partis.
 * `supabase` doit pouvoir lire les tables mail_* (session admin, ou robot pour la tâche planifiée). */
export async function traiterFile(
  supabase: SupabaseClient,
  limiteLot = Math.max(1, Number(process.env.MAILS_LOT) || 200),
  seulement?: { email: string; modele: string },
) {
  const fin = Date.now() + 240_000;
  const debutJour = new Date();
  debutJour.setUTCHours(0, 0, 0, 0);
  const { count: dejaAujourdhui } = await supabase
    .from('mail_envois')
    .select('id', { count: 'exact', head: true })
    .in('statut', ['envoye', 'simule'])
    .gte('envoye_le', debutJour.toISOString());
  const reste = Math.max(0, plafondJour() - (dejaAujourdhui ?? 0));
  const bilan = { envoyes: 0, simules: 0, annules: 0, erreurs: 0, plafondAtteint: reste === 0 };
  if (!reste) return bilan;

  let requete = supabase
    .from('mail_envois')
    .select('id, email, modele, campagne, donnees, abonne_id, mail_abonnes(prenom, jeton, desinscrit_le, rebond_le, cree_le)')
    .eq('statut', 'planifie');
  // Envoi immédiat d'un seul mail (bienvenue juste après l'inscription au pop-up).
  if (seulement) requete = requete.eq('email', seulement.email).eq('modele', seulement.modele);
  const { data: aFaire, error } = await requete
    .lte('planifie_pour', new Date().toISOString())
    .order('planifie_pour')
    .limit(Math.min(reste, limiteLot));
  if (error) throw new Error(error.message);
  if (!aFaire?.length) return bilan;

  const { data: modeles } = await supabase.from('mail_modeles').select('cle, sujet, html, actif');
  const parCle = new Map((modeles ?? []).map((m) => [m.cle as string, m as { sujet: string; html: string; actif: boolean }]));
  const idsCampagnes = [...new Set(aFaire.map((e) => e.campagne).filter(Boolean) as string[])];
  const { data: campagnes } = idsCampagnes.length
    ? await supabase.from('mail_campagnes').select('id, sujet, html, statut').in('id', idsCampagnes)
    : { data: [] };
  const parCampagne = new Map((campagnes ?? []).map((c) => [c.id as string, c as { sujet: string; html: string; statut: string }]));

  const aCommandeDepuis = async (email: string, depuis: string) => {
    const { count } = await supabase
      .from('hub_commandes_shopify_cache')
      .select('shopify_id', { count: 'exact', head: true })
      .ilike('email', email)
      .gte('cree_le', depuis);
    return !!count;
  };

  for (const e of aFaire) {
    if (Date.now() > fin) break;
    const ab = (Array.isArray(e.mail_abonnes) ? e.mail_abonnes[0] : e.mail_abonnes) as
      | { prenom: string | null; jeton: string; desinscrit_le: string | null; rebond_le: string | null; cree_le: string }
      | null;
    const maj = (champs: Record<string, unknown>) => supabase.from('mail_envois').update(champs).eq('id', e.id).select('id');
    const annuler = async (raison: string) => {
      await maj({ statut: 'annule', erreur: raison });
      bilan.annules++;
    };
    if (!ab || ab.desinscrit_le || ab.rebond_le) {
      await annuler('désinscrit ou adresse invalide');
      continue;
    }
    const donnees = (e.donnees ?? null) as DonneesEnvoi;
    let def: DefModele | null = null;
    if (e.campagne) {
      const c = parCampagne.get(e.campagne);
      if (!c || c.statut === 'annulee') {
        await annuler('campagne annulée');
        continue;
      }
      def = c;
    } else {
      const m = parCle.get(e.modele);
      if (m && !m.actif) {
        await annuler('modèle éteint dans le Hub');
        continue;
      }
      def = m ?? null;
    }
    if (e.modele.startsWith('relance') && (await aCommandeDepuis(e.email, ab.cree_le))) {
      await annuler('a commandé depuis son inscription');
      continue;
    }
    if (e.modele.startsWith('panier') && donnees?.depuis && (await aCommandeDepuis(e.email, donnees.depuis))) {
      await annuler('a commandé depuis son panier');
      continue;
    }
    try {
      const mail = preparerMail(e.modele, e.email, ab.prenom, ab.jeton, { def, donnees });
      const r = await envoyerMail(mail);
      await maj({
        statut: r.simule ? 'simule' : 'envoye',
        sujet: mail.sujet,
        envoye_le: new Date().toISOString(),
        fournisseur: r.fournisseur,
        message_id: r.id || null,
        erreur: null,
      });
      if (r.simule) bilan.simules++;
      else bilan.envoyes++;
    } catch (err) {
      await maj({ statut: 'erreur', erreur: err instanceof Error ? err.message.slice(0, 500) : String(err) });
      bilan.erreurs++;
    }
  }
  return bilan;
}
