import { fournisseur, mailsActifs, MODELES, plafondJour, preparerMail } from '@/lib/mails';
import { exigerAdmin } from '@/lib/roles';
import { brevoConfigure } from '@/lib/brevo';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';

import { ImportBrevo } from './ImportBrevo';
import { MailsClient } from './MailsClient';

/** Mails — remplace Brevo (2026-12-11). Inscrits du pop-up, file d'envoi, aperçu des modèles.
 * L'envoi réel reste coupé tant que MAILS_ACTIFS n'est pas à « true » sur Railway. */
export default async function MailsPage() {
  await exigerAdmin();
  const supabase = await creerClientSupabaseServeur();
  const compte = (q: PromiseLike<{ count: number | null }>) => q.then((r) => r.count ?? 0);
  const [inscrits, desinscrits, planifies, simules, envoyes, erreurs, derniers, file, importes] = await Promise.all([
    compte(supabase.from('mail_abonnes').select('id', { count: 'exact', head: true }).is('desinscrit_le', null)),
    compte(supabase.from('mail_abonnes').select('id', { count: 'exact', head: true }).not('desinscrit_le', 'is', null)),
    compte(supabase.from('mail_envois').select('id', { count: 'exact', head: true }).eq('statut', 'planifie')),
    compte(supabase.from('mail_envois').select('id', { count: 'exact', head: true }).eq('statut', 'simule')),
    compte(supabase.from('mail_envois').select('id', { count: 'exact', head: true }).eq('statut', 'envoye')),
    compte(supabase.from('mail_envois').select('id', { count: 'exact', head: true }).eq('statut', 'erreur')),
    supabase
      .from('mail_abonnes')
      .select('email, prenom, source, pays, cree_le, desinscrit_le')
      .order('cree_le', { ascending: false })
      .limit(50)
      .then((r) => r.data ?? []),
    supabase
      .from('mail_envois')
      .select('id, email, modele, statut, planifie_pour, envoye_le, fournisseur, erreur')
      .order('cree_le', { ascending: false })
      .limit(50)
      .then((r) => r.data ?? []),
    compte(supabase.from('mail_abonnes').select('id', { count: 'exact', head: true }).eq('source', 'brevo')),
  ]);

  // Aperçus avec un faux destinataire : on voit exactement ce que recevra un inscrit. Les modèles
  // copiés de Brevo (mail_modeles) remplacent ceux du code ; seuls les mails allumés sont montrés.
  const { data: enBase } = await supabase.from('mail_modeles').select('cle, libelle, quand, sujet, html, actif').order('cle');
  const parCle = new Map((enBase ?? []).map((m) => [m.cle, m]));
  const cles = [...new Set([...(enBase ?? []).map((m) => m.cle), ...Object.keys(MODELES)])];
  const exemple = {
    panier_url: 'https://pimp-it.store/cart',
    articles: [{ nom: "Pin's pour Clogs - Exemple", prix: '2,00', image: 'https://cdn.shopify.com/s/files/1/0575/8284/6117/files/Dollars_Verts_Money.png', url: 'https://pimp-it.store' }],
  };
  const apercus = cles
    .filter((cle) => parCle.get(cle)?.actif ?? true)
    .flatMap((cle) => {
      const b = parCle.get(cle);
      const code = MODELES[cle];
      if (!b?.html && !code) return [];
      const mail = preparerMail(cle, 'exemple@exemple.fr', 'Léa', '00000000-0000-0000-0000-000000000000', { def: b?.html ? b : null, donnees: exemple });
      return [{ cle, libelle: b?.libelle ?? code.libelle, quand: b?.quand ?? code.quand, sujet: mail.sujet, html: mail.html }];
    });

  return (
    <div>
      <ImportBrevo configure={brevoConfigure()} dejaImportes={importes} modelesCopies={(enBase ?? []).length} />
      <MailsClient
        reglages={{
          actifs: mailsActifs(),
          fournisseur: fournisseur(),
          plafond: plafondJour(),
          expediteur: process.env.MAILS_EXPEDITEUR ?? null,
          code: process.env.MAILS_CODE_BIENVENUE ?? null,
          clesSes: !!(process.env.AWS_SES_ACCESS_KEY_ID && process.env.AWS_SES_SECRET_ACCESS_KEY),
          cleResend: !!process.env.RESEND_API_KEY,
        }}
        chiffres={{ inscrits, desinscrits, planifies, simules, envoyes, erreurs }}
        derniers={derniers}
        file={file}
        apercus={apercus}
      />
    </div>
  );
}
