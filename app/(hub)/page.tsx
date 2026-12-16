import Link from 'next/link';

import { calculerBenefices } from '@/lib/benefice';
import { dateDuJourFrance, debutJourFrance, debutMoisFrance } from '@/lib/dateFrance';
import { ventesShopifyDepuis } from '@/lib/shopify';
import { determinerRoleHub } from '@/lib/roles';
import { creerClientSupabaseServeur } from '@/lib/supabase/server';
import { paginerToutesLesLignes } from '@/lib/supabase/pagination';
import { PAGES_A_TRAVAILLER } from './menu';
import { chargerTachesQuotidiennes } from './taches-quotidiennes-actions';
import { TachesQuotidiennesCard } from './TachesQuotidiennesCard';

// Le tableau de bord doit toujours refléter l'instant présent (cf. discussion 2026-08-27 : "à
// chaque fois qu'on clique dessus ça actualise les chiffres") — sans ça, Next.js peut resservir un
// rendu mis en cache d'une visite précédente au lieu de refaire les requêtes Supabase/Shopify.
export const dynamic = 'force-dynamic';

function formatMontant(montant: number): string {
  return montant.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
}

function tempsRelatif(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const heures = Math.floor(minutes / 60);
  if (heures < 24) return `il y a ${heures} h`;
  return `il y a ${Math.floor(heures / 24)} j`;
}

function EtatVide({ texte }: { texte: string }) {
  return <p className="flex h-full items-center justify-center text-center text-sm text-slate-400">{texte}</p>;
}

export default async function DashboardPage() {
  const supabase = await creerClientSupabaseServeur();
  const { role, profil } = await determinerRoleHub();
  // Le rôle "local" ne doit voir que le CA en ligne (Shopify/TikTok Shop), pas le détail des ventes
  // pop-up (SumUp/espèces, par pop-up ou hors pop-up) ni le CA du mois qui les agrège — cf.
  // discussion 2026-08-29. On évite carrément d'interroger ces tables pour ce rôle plutôt que de
  // juste cacher l'affichage : pas de données sensibles chargées côté serveur pour rien.
  const estAdmin = role === 'admin';

  // Cf. lib/dateFrance.ts — jamais `new Date(); setHours(0,0,0,0)`, qui utilise le fuseau du
  // serveur (UTC sur Railway) et décalait "aujourd'hui" de 1-2h par rapport à la France (incident
  // du 2026-09-15 : 139 € affichés en ligne au lieu de 436 €, ventes du tout début de journée
  // exclues en silence).
  const debutJour = debutJourFrance();
  const debutMois = debutMoisFrance();

  const requetePopUpVide = Promise.resolve({ data: null });

  interface VenteSumupLite {
    montant: number;
    statut: string;
    sumup_email?: string | null;
  }
  interface VenteEspeceLite {
    montant: number;
    statut: string;
    pop_up_id?: string | null;
  }

  // Cf. incident du 2026-09-15 : "CA du mois" affichait un chiffre trop bas passé un certain volume
  // — PostgREST plafonne .select() à 1000 lignes par défaut sans erreur, et ventes_sumup/
  // ventes_especes dépassent largement ce volume sur un mois entier (cf. lib/supabase/pagination.ts).
  // Paginé ici plutôt qu'un simple .select(), y compris pour "le jour" par prudence (le volume
  // quotidien reste sous 1000 aujourd'hui mais grossira).
  const [
    { data: popUps },
    { data: emailsSumUp },
    ventesSumup,
    ventesEspeces,
    ventesMoisSumup,
    ventesMoisEspeces,
    ventesShopifyJour,
    ventesShopifyMois,
    { data: commandesFournisseurRecentes },
    { data: commandesPopUpRecentes },
    tachesQuotidiennes,
    { data: syncSumUp },
    beneficeJour,
    { count: nbCommandesWebAFaire },
    { count: nbColisNonScannes },
    { count: nbTikTokAExpedier },
  ] = await Promise.all([
    estAdmin ? supabase.from('pop_ups').select('id, nom').order('nom') : requetePopUpVide,
    estAdmin ? supabase.from('sumup_emails_pop_up').select('email, pop_up_id') : requetePopUpVide,
    estAdmin
      ? paginerToutesLesLignes<VenteSumupLite>((debut, fin) =>
          supabase
            .from('ventes_sumup')
            .select('montant, statut, sumup_email')
            .gte('horodatage', debutJour.toISOString())
            .range(debut, fin),
        )
      : Promise.resolve([]),
    estAdmin
      ? paginerToutesLesLignes<VenteEspeceLite>((debut, fin) =>
          supabase
            .from('ventes_especes')
            .select('montant, statut, pop_up_id')
            .gte('created_at', debutJour.toISOString())
            .range(debut, fin),
        )
      : Promise.resolve([]),
    estAdmin
      ? paginerToutesLesLignes<VenteSumupLite>((debut, fin) =>
          supabase.from('ventes_sumup').select('montant, statut').gte('horodatage', debutMois.toISOString()).range(debut, fin),
        )
      : Promise.resolve([]),
    estAdmin
      ? paginerToutesLesLignes<VenteEspeceLite>((debut, fin) =>
          supabase.from('ventes_especes').select('montant, statut').gte('created_at', debutMois.toISOString()).range(debut, fin),
        )
      : Promise.resolve([]),
    // Chiffres en ligne (Shopify + TikTok Shop) — cf. discussion 2026-08-27 : le tableau de bord ne
    // montrait que les ventes en pop-up (SumUp/espèces), pas la boutique en ligne.
    ventesShopifyDepuis(debutJour.toISOString()),
    ventesShopifyDepuis(debutMois.toISOString()),
    supabase.from('hub_purchase_orders').select('id, ref, label, statut, date_creation, date_reception').order('date_creation', { ascending: false }).limit(5),
    supabase.from('commandes_pop_up').select('id, statut, envoyee_at, recue_at, pop_up:pop_ups(nom)').order('envoyee_at', { ascending: false }).limit(5),
    chargerTachesQuotidiennes(),
    // cf. migration 0077 (App Pimp It) — dernière exécution (succès ou échec) de la synchro SumUp,
    // écrite par la fonction elle-même à chaque appel (cron ou manuel) : donne un signal de
    // fraîcheur vérifiable dans l'UI plutôt qu'une simple affirmation que "le cron tourne".
    estAdmin
      ? supabase.from('ventes_sumup_sync_etat').select('derniere_execution_le, ok, message, declenche_par').eq('id', true).maybeSingle()
      : requetePopUpVide,
    // Gain net HT du jour, site et TikTok (lib/benefice.ts, page Bénéfice par jour) — admins seulement.
    estAdmin ? calculerBenefices([dateDuJourFrance()]).then((r) => r.lignes[0].chiffres).catch(() => null) : Promise.resolve(null),
    // « À faire aujourd'hui » (refonte 2026-12-16) : mêmes règles que l'app (Stock > Local >
    // Commandes web) — à préparer, et colis La Poste pas scannés 6 jours après l'impression.
    supabase.from('commandes_web').select('id', { count: 'exact', head: true }).eq('statut', 'a_faire'),
    supabase
      .from('commandes_web')
      .select('id', { count: 'exact', head: true })
      .eq('source', 'laposte')
      .is('laposte_premier_scan_at', null)
      .not('suivi_verifie_at', 'is', null)
      .lt('lot_at', new Date(Date.now() - 6 * 24 * 3600 * 1000).toISOString()),
    estAdmin
      ? supabase.from('tiktok_commandes').select('order_id', { count: 'exact', head: true }).eq('statut', 'AWAITING_SHIPMENT')
      : Promise.resolve({ count: null }),
  ]);

  // Chiffres du jour séparés par pop-up (cf. discussion 2026-08-27 : "séparer les pop up"), et par
  // source dans chaque pop-up : "montant SumUp" (ventes_sumup — tout ce que SumUp a synchronisé,
  // carte ET espèces passées sur le terminal) vs "montant appli" (ventes_especes — espèces
  // déclarées à la main dans l'écran Ventes de l'app). Même distinction déjà établie côté app dans
  // RecapVentesEcran.tsx ("Espèce appli" vs "Espèce SumUp") : les fusionner masquait les écarts
  // entre les deux sources, d'où la demande de les remettre côte à côte plutôt qu'additionnées.
  //
  // pop_up_id n'est pas fiable : la réattribution automatique (fonction sync-ventes-sumup) ne va
  // pas au bout de la table (bug distinct, ~78% des ventes SumUp sans pop_up_id constaté le
  // 2026-08-27) — cf. discussion 2026-08-28 : "uniquement en fonction du mail attribué". Le CA
  // SumUp par pop-up vient donc exclusivement de sumup_emails_pop_up (email → pop-up déclaré à la
  // main, source de vérité), pas de pop_up_id ni du GPS. Tout email SumUp non déclaré dans cette
  // table (y compris un compte personnel comme octave.blanc@gmail.com, pas retiré de la table pour
  // l'instant) tombe dans "Ventes hors pop-up" plutôt que d'être silencieusement compté ou perdu.
  const popUpIdParEmail = new Map((emailsSumUp ?? []).map((e) => [e.email, e.pop_up_id]));

  const sumupParPopUp = new Map<string, number>();
  let sumupHorsPopUp = 0;
  for (const v of ventesSumup ?? []) {
    if (v.statut !== 'SUCCESSFUL') continue;
    const popUpId = v.sumup_email ? popUpIdParEmail.get(v.sumup_email) : undefined;
    if (popUpId) sumupParPopUp.set(popUpId, (sumupParPopUp.get(popUpId) ?? 0) + v.montant);
    else sumupHorsPopUp += v.montant;
  }
  const especesParPopUp = new Map<string, number>();
  for (const v of ventesEspeces ?? []) {
    if (v.statut !== 'confirmee' || !v.pop_up_id) continue;
    especesParPopUp.set(v.pop_up_id, (especesParPopUp.get(v.pop_up_id) ?? 0) + v.montant);
  }
  const chiffresParPopUp = (popUps ?? [])
    .map((p) => ({ nom: p.nom, sumup: sumupParPopUp.get(p.id) ?? 0, appli: especesParPopUp.get(p.id) ?? 0 }))
    .filter((p) => p.sumup > 0 || p.appli > 0);

  // Cf. retour utilisateur du 2026-09-15 : même agrégation que caMois (SumUp + espèces + Shopify +
  // TikTok), mais sur la journée en cours plutôt que le mois — pour un visuel du jour tous canaux
  // confondus, pas seulement pop-up par pop-up.
  const caJour =
    (ventesSumup ?? []).filter((v) => v.statut === 'SUCCESSFUL').reduce((s, v) => s + v.montant, 0) +
    (ventesEspeces ?? []).filter((v) => v.statut === 'confirmee').reduce((s, v) => s + v.montant, 0) +
    ventesShopifyJour.shopify +
    // TikTok : commandes TikTok importées (même chiffre que la carte TikTok Shop) quand on les a.
    (beneficeJour ? beneficeJour.tkVentes : ventesShopifyJour.tiktok);

  const caMois =
    (ventesMoisSumup ?? []).filter((v) => v.statut === 'SUCCESSFUL').reduce((s, v) => s + v.montant, 0) +
    (ventesMoisEspeces ?? []).filter((v) => v.statut === 'confirmee').reduce((s, v) => s + v.montant, 0) +
    ventesShopifyMois.shopify +
    ventesShopifyMois.tiktok;

  // Signal de fraîcheur de la synchro SumUp (cf. migration 0077, App Pimp It) : le cron tourne
  // toutes les 15 min, donc un écart de plus de 30 min (ou un dernier passage en échec) mérite un
  // signalement visible plutôt qu'un CA silencieusement à zéro comme avant.
  const syncSumUpMinutes = syncSumUp ? Math.floor((Date.now() - new Date(syncSumUp.derniere_execution_le).getTime()) / 60000) : null;
  const syncSumUpEnPanne = !syncSumUp || syncSumUp.ok === false || syncSumUpMinutes === null || syncSumUpMinutes > 30;

  interface Evenement {
    id: string;
    texte: string;
    quand: string;
    href: string;
  }
  const evenements: Evenement[] = [];
  for (const c of commandesFournisseurRecentes ?? []) {
    if (c.statut === 'recu' && c.date_reception) {
      evenements.push({ id: `cf-r-${c.id}`, texte: `Commande ${c.ref} réceptionnée`, quand: c.date_reception, href: '/commandes' });
    } else {
      evenements.push({ id: `cf-c-${c.id}`, texte: `Commande ${c.ref} créée — ${c.label}`, quand: c.date_creation, href: '/commandes' });
    }
  }
  for (const c of commandesPopUpRecentes ?? []) {
    const popUpNom = (c.pop_up as unknown as { nom: string } | null)?.nom ?? '?';
    if (c.statut === 'recue' && c.recue_at) {
      evenements.push({ id: `cp-r-${c.id}`, texte: `Commande reçue — ${popUpNom}`, quand: c.recue_at, href: '/local' });
    } else if (c.envoyee_at) {
      evenements.push({ id: `cp-e-${c.id}`, texte: `Commande envoyée à ${popUpNom}`, quand: c.envoyee_at, href: '/local' });
    }
  }
  evenements.sort((a, b) => new Date(b.quand).getTime() - new Date(a.quand).getTime());
  const derniersEvenements = evenements.slice(0, 5);

  const aFaire = [
    { n: nbCommandesWebAFaire ?? 0, texte: 'commande(s) web à préparer', href: '/commandes-shopify', icone: '📦', urgent: false },
    { n: nbColisNonScannes ?? 0, texte: 'colis La Poste pas scanné(s) depuis 6 jours', href: '/commandes-shopify', icone: '⚠️', urgent: true },
    ...(estAdmin
      ? [{ n: nbTikTokAExpedier ?? 0, texte: 'commande(s) TikTok à expédier', href: 'https://seller-fr.tiktok.com/order', icone: '🎵', urgent: false }]
      : []),
  ];
  const aFaireActifs = aFaire.filter((t) => t.n > 0);
  const aujourdhui = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const ventesTikTokJour = beneficeJour ? beneficeJour.tkVentes : ventesShopifyJour.tiktok;
  const caPhysiqueJour = chiffresParPopUp.reduce((s, p) => s + p.sumup + p.appli, 0) + sumupHorsPopUp;

  return (
    <div className="flex flex-col gap-6">
      {/* En-tête « Ma journée » (refonte 2026-12-16) */}
      <div>
        <p className="text-sm font-medium capitalize text-slate-400">{aujourdhui}</p>
        <h1 className="mt-0.5 text-3xl font-bold tracking-tight text-slate-900">
          {profil?.nom_complet ? `Bonjour ${profil.nom_complet.split(' ')[0]}` : 'Ma journée'}
        </h1>
      </div>

      {/* Les 3 chiffres qui comptent */}
      {estAdmin && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl bg-[#15141F] p-6 text-white shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Gagné aujourd&apos;hui (HT)</p>
            <p className={`mt-2 text-4xl font-bold ${beneficeJour && beneficeJour.benefice < 0 ? 'text-red-300' : 'text-emerald-300'}`}>
              {beneficeJour ? formatMontant(beneficeJour.benefice) : '—'}
            </p>
            <Link href="/rentabilite" className="mt-2 inline-block text-xs font-semibold text-slate-400 hover:text-white">
              Site + TikTok, après produits, envois et pubs →
            </Link>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">CA du jour · tous canaux</p>
            <p className="mt-2 text-4xl font-bold text-slate-900">{formatMontant(caJour)}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">CA du mois · tous canaux</p>
            <p className="mt-2 text-4xl font-bold text-slate-900">{formatMontant(caMois)}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* En ligne */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sm">🌐</span>
            <h2 className="text-sm font-bold text-slate-900">En ligne aujourd&apos;hui</h2>
            <span className="ml-auto text-sm font-bold text-slate-900">{formatMontant(ventesShopifyJour.shopify + ventesTikTokJour)}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-sky-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">Site Shopify</p>
              <p className="mt-1 text-2xl font-bold text-sky-900">{formatMontant(ventesShopifyJour.shopify)}</p>
              {beneficeJour && (
                <p className="mt-1 text-xs font-semibold text-sky-800">
                  Gain net HT{' '}
                  <span className={beneficeJour.gainSite >= 0 ? 'text-emerald-700' : 'text-red-700'}>{formatMontant(beneficeJour.gainSite)}</span>
                </p>
              )}
            </div>
            <div className="rounded-xl bg-pink-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-pink-700">TikTok Shop</p>
              <p className="mt-1 text-2xl font-bold text-pink-900">{formatMontant(ventesTikTokJour)}</p>
              {beneficeJour && (
                <p className="mt-1 text-xs font-semibold text-pink-800">
                  Gain net HT{' '}
                  <span className={beneficeJour.gainTikTok >= 0 ? 'text-emerald-700' : 'text-red-700'}>{formatMontant(beneficeJour.gainTikTok)}</span>
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Physique */}
        {estAdmin && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-sm">🏪</span>
              <h2 className="text-sm font-bold text-slate-900">Pop-ups aujourd&apos;hui</h2>
              <span className="ml-auto text-sm font-bold text-slate-900">{formatMontant(caPhysiqueJour)}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {chiffresParPopUp.map((p) => (
                <div key={p.nom} className="rounded-xl bg-amber-50/60 p-4">
                  <p className="truncate text-xs font-semibold uppercase tracking-wide text-amber-800">{p.nom}</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900">{formatMontant(p.sumup + p.appli)}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    SumUp {formatMontant(p.sumup)} · Appli {formatMontant(p.appli)}
                  </p>
                </div>
              ))}
              {sumupHorsPopUp > 0 && (
                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">SumUp hors pop-up</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900">{formatMontant(sumupHorsPopUp)}</p>
                </div>
              )}
              {chiffresParPopUp.length === 0 && sumupHorsPopUp === 0 && (
                <p className="col-span-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Aucune vente en pop-up pour l&apos;instant.</p>
              )}
            </div>
            <p className={`mt-4 flex items-center gap-1.5 text-xs font-medium ${syncSumUpEnPanne ? 'text-red-500' : 'text-slate-400'}`}>
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${syncSumUpEnPanne ? 'bg-red-500' : 'bg-emerald-500'}`} />
              {syncSumUp
                ? `Synchro SumUp ${syncSumUp.ok ? '' : '(échec) '}— ${tempsRelatif(syncSumUp.derniere_execution_le)}`
                : 'Synchro SumUp — jamais exécutée'}
            </p>
          </section>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* À faire aujourd'hui */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-sm">✅</span>
            <h2 className="text-sm font-bold text-slate-900">À faire aujourd&apos;hui</h2>
          </div>
          {aFaireActifs.length === 0 ? (
            <p className="rounded-xl bg-emerald-50 p-4 text-sm font-medium text-emerald-800">Rien en attente, tout est à jour 🎉</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {aFaireActifs.map((t) => (
                <li key={t.texte}>
                  <Link
                    href={t.href}
                    className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm transition ${
                      t.urgent ? 'bg-red-50 text-red-800 hover:bg-red-100' : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{t.icone}</span>
                    <span className="text-lg font-bold">{t.n}</span>
                    <span className="flex-1">{t.texte}</span>
                    <span className="text-xs font-semibold opacity-60">Ouvrir →</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-slate-400">Activité récente</h3>
          {derniersEvenements.length === 0 ? (
            <EtatVide texte="Rien à signaler pour l'instant" />
          ) : (
            <ul className="flex flex-col gap-0.5">
              {derniersEvenements.map((e) => (
                <li key={e.id}>
                  <Link href={e.href} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                    <span className="flex-1 truncate text-slate-600">{e.texte}</span>
                    <span className="shrink-0 text-xs text-slate-400">{tempsRelatif(e.quand)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Tâches quotidiennes — checklist cochée à la main (cf. discussion 2026-08-27) */}
        <div className="flex min-h-[300px] flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <TachesQuotidiennesCard tachesInitiales={tachesQuotidiennes} />
        </div>
      </div>

      {/* Pages à travailler (menu : badge « à travailler ») */}
      {estAdmin && PAGES_A_TRAVAILLER.length > 0 && (
        <section className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/40 p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-sm">🛠️</span>
            <h2 className="text-sm font-bold text-slate-900">Pages à travailler</h2>
            <span className="text-xs text-slate-500">— les prochains chantiers du Hub</span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {PAGES_A_TRAVAILLER.map((p) => (
              <Link key={p.href} href={p.href} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-amber-200 transition hover:ring-amber-400">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">
                  {p.espaceIcone} {p.espace}
                </p>
                <p className="mt-1 text-sm font-bold text-slate-900">{p.label}</p>
                {p.pourquoi && <p className="mt-1 text-xs text-slate-500">{p.pourquoi}</p>}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
