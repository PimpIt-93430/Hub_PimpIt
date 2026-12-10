'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { PRIX_LETTRE_VERTE_SUIVIE_HT } from '@/lib/laposte';
import { PAYS_REGLES, nomPays, type ClassePoids, type ClasseDestination, type RegleLivraison } from '@/lib/regles-livraison';
import type { OptionExpedition } from '@/lib/sendcloud';
import type { PossibiliteExpedition } from '@/lib/shopify';
import { chargerOptionsExpeditionCompte, chargerOptionsExpeditionPays, chargerPossibilitesExpedition, enregistrerReglesLivraison } from './actions';
import { chargerExpediteur, versSendcloudAddress } from './expedition-commun';

const LABEL_POIDS: Record<ClassePoids, string> = { leger: 'Léger', lourd: 'Lourd', tous: 'Tous poids' };
const LABEL_DESTINATION: Record<ClasseDestination, string> = { france: 'France', international: 'International', tous: 'Toutes destinations' };

const VALEUR_LAPOSTE = '__laposte__';
const VALEUR_VIDE = '';

/** Une ligne = une possibilité réelle de la boutique Shopify (mode de livraison × poids ×
 * destination, cf. actions.ts chargerPossibilitesExpedition) ou une possibilité ajoutée à la main
 * pour un cas non couvert par la config Shopify actuelle (ex. commande créée manuellement). */
interface Ligne {
  cle: string;
  moyenExpedition: string;
  poids: ClassePoids;
  destination: ClasseDestination;
  manuelle: boolean;
}

/** Éditeur des règles de livraison (cf. retour utilisateur du 2026-09-05 : "il faudrait que tu
 * mettes toutes les possibilités shopify avec poids et destination et moi je match avec mes règles
 * comme ça c'est simple et tout le reste de la logique tu enlèves") — toutes les combinaisons
 * réelles (mode de livraison Shopify × poids × destination) sont listées automatiquement (interrogé
 * en direct, cf. lib/shopify.ts listerPossibilitesExpedition), l'utilisateur choisit juste le
 * transporteur pour chacune. Plus de mot-clé à taper, plus de zone/legerUniquement séparés — le
 * poids et la destination sont déjà ceux de la vraie commande. */
export function ReglesLivraisonPanel({
  regles,
  onChange,
  onFermer,
}: {
  regles: RegleLivraison[];
  onChange: (regles: RegleLivraison[]) => void;
  onFermer: () => void;
}) {
  const [brouillon, setBrouillon] = useState(regles);
  const [possibilites, setPossibilites] = useState<PossibiliteExpedition[]>([]);
  const [optionsFrance, setOptionsFrance] = useState<OptionExpedition[]>([]);
  const [optionsInternational, setOptionsInternational] = useState<OptionExpedition[]>([]);
  const [chargement, setChargement] = useState(true);
  const [ajoutManuel, setAjoutManuel] = useState(false);
  const [nouveauMoyen, setNouveauMoyen] = useState('');
  const [nouveauPoids, setNouveauPoids] = useState<ClassePoids>('tous');
  const [nouvelleDestination, setNouvelleDestination] = useState<ClasseDestination>('tous');
  const [erreur, setErreur] = useState<string | null>(null);
  // Règles par pays (cf. retour utilisateur du 2026-12-10) — offres Sendcloud chargées par pays,
  // à la demande (adresse représentative du pays, cf. actions.ts chargerOptionsExpeditionPays).
  const [optionsParPays, setOptionsParPays] = useState<Record<string, OptionExpedition[]>>({});
  const paysDemandes = useRef(new Set<string>());
  const [ajoutPays, setAjoutPays] = useState(false);
  const [nouveauPaysCode, setNouveauPaysCode] = useState('');
  const [nouveauPaysMoyen, setNouveauPaysMoyen] = useState('');
  const [nouveauPaysPoids, setNouveauPaysPoids] = useState<ClassePoids>('tous');

  useEffect(() => {
    const expediteur = chargerExpediteur();
    const chargements: Promise<void>[] = [
      chargerPossibilitesExpedition()
        .then(setPossibilites)
        .catch(() => setPossibilites([])),
    ];
    if (expediteur.adresse1) {
      const adresse = versSendcloudAddress(expediteur);
      chargements.push(
        Promise.all([
          chargerOptionsExpeditionCompte(adresse, 'france').catch(() => []),
          chargerOptionsExpeditionCompte(adresse, 'international').catch(() => []),
        ]).then(([france, international]) => {
          setOptionsFrance(france);
          setOptionsInternational(international);
        }),
      );
    }
    Promise.all(chargements).finally(() => setChargement(false));
  }, []);

  const grouperParTransporteur = (liste: OptionExpedition[]) => {
    const groupes = new Map<string, OptionExpedition[]>();
    for (const o of liste) {
      const offres = groupes.get(o.transporteurNom) ?? [];
      offres.push(o);
      groupes.set(o.transporteurNom, offres);
    }
    return [...groupes.entries()];
  };
  const parTransporteurFrance = useMemo(() => grouperParTransporteur(optionsFrance), [optionsFrance]);
  const parTransporteurInternational = useMemo(() => grouperParTransporteur(optionsInternational), [optionsInternational]);

  // Fusionne les possibilités réelles (Shopify) avec les règles manuelles existantes qui ne
  // correspondent à aucune possibilité live (ex. "Expédition" — texte vu sur de vraies commandes
  // mais absent de la config actuelle des profils d'expédition, cf. commande créée à la main) —
  // jamais perdues silencieusement, affichées à part avec un badge "ajoutée à la main".
  const lignes = useMemo<Ligne[]>(() => {
    // Filtre défensif : jamais une ligne sans texte de mode de livraison (donnée malformée en amont,
    // ex. ancien format localStorage pas complètement nettoyé) — mieux vaut l'ignorer que produire
    // une ligne vide ou une clé React dupliquée.
    const clesVues = new Set<string>();
    const deLaBoutique: Ligne[] = [];
    for (const p of possibilites) {
      if (!p.moyenExpedition) continue;
      const cle = `${p.moyenExpedition}|${p.poids}|${p.destination}`;
      if (clesVues.has(cle)) continue;
      clesVues.add(cle);
      deLaBoutique.push({ cle, moyenExpedition: p.moyenExpedition, poids: p.poids, destination: p.destination, manuelle: false });
    }
    const manuelles: Ligne[] = [];
    for (const r of brouillon) {
      if (r.pays) continue;
      if (!r.moyenExpedition) continue;
      const cle = `${r.moyenExpedition}|${r.poids}|${r.destination}`;
      if (clesVues.has(cle)) continue;
      clesVues.add(cle);
      manuelles.push({ cle, moyenExpedition: r.moyenExpedition, poids: r.poids, destination: r.destination, manuelle: true });
    }
    return [...deLaBoutique, ...manuelles];
  }, [possibilites, brouillon]);

  const sauvegarder = (suivant: RegleLivraison[]) => {
    const precedent = brouillon;
    setErreur(null);
    setBrouillon(suivant);
    onChange(suivant);
    // Partagé entre tous les profils/ordinateurs (cf. retour utilisateur du 2026-09-14) — mise à
    // jour optimiste ci-dessus, annulée si l'enregistrement échoue plutôt que de laisser croire que
    // c'est enregistré alors que ça ne l'est pas ailleurs.
    enregistrerReglesLivraison(suivant).catch((e) => {
      setErreur(e instanceof Error ? e.message : "Échec de l'enregistrement.");
      setBrouillon(precedent);
      onChange(precedent);
    });
  };

  const regleDe = (l: Ligne) => brouillon.find((r) => !r.pays && r.moyenExpedition === l.moyenExpedition && r.poids === l.poids && r.destination === l.destination);

  const definirTransporteur = (l: Ligne, valeur: string) => {
    const existante = regleDe(l);
    if (valeur === VALEUR_VIDE) {
      if (existante) sauvegarder(brouillon.filter((r) => r.id !== existante.id));
      return;
    }
    const transporteur = valeur === VALEUR_LAPOSTE ? 'laposte' : 'sendcloud';
    const code = valeur === VALEUR_LAPOSTE ? '' : valeur;
    if (existante) {
      sauvegarder(brouillon.map((r) => (r.id === existante.id ? { ...r, transporteur, code } : r)));
    } else {
      sauvegarder([
        ...brouillon,
        { id: `regle-${Date.now()}-${Math.random()}`, moyenExpedition: l.moyenExpedition, poids: l.poids, destination: l.destination, transporteur, code, pays: '' },
      ]);
    }
  };

  const supprimerLigneManuelle = (l: Ligne) => {
    sauvegarder(brouillon.filter((r) => r.pays || !(r.moyenExpedition === l.moyenExpedition && r.poids === l.poids && r.destination === l.destination)));
  };

  const ajouterManuelle = () => {
    if (!nouveauMoyen.trim()) return;
    sauvegarder([
      ...brouillon,
      {
        id: `regle-${Date.now()}`,
        moyenExpedition: nouveauMoyen.trim(),
        poids: nouveauPoids,
        destination: nouvelleDestination,
        transporteur: 'sendcloud',
        code: '',
        pays: '',
      },
    ]);
    setNouveauMoyen('');
    setNouveauPoids('tous');
    setNouvelleDestination('tous');
    setAjoutManuel(false);
  };

  const reglesPays = useMemo(
    () => brouillon.filter((r) => r.pays).sort((a, b) => nomPays(a.pays).localeCompare(nomPays(b.pays), 'fr')),
    [brouillon],
  );
  const moyensConnus = useMemo(() => {
    const s = new Set<string>();
    for (const p of possibilites) if (p.moyenExpedition) s.add(p.moyenExpedition);
    for (const r of brouillon) if (r.moyenExpedition) s.add(r.moyenExpedition);
    return [...s].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [possibilites, brouillon]);

  const paysACharger = useMemo(() => [...new Set(reglesPays.map((r) => r.pays))].join(','), [reglesPays]);
  useEffect(() => {
    const expediteur = chargerExpediteur();
    if (!expediteur.adresse1 || !paysACharger) return;
    const adresse = versSendcloudAddress(expediteur);
    for (const pays of paysACharger.split(',')) {
      if (paysDemandes.current.has(pays)) continue;
      paysDemandes.current.add(pays);
      chargerOptionsExpeditionPays(adresse, pays)
        .catch(() => [] as OptionExpedition[])
        .then((options) => setOptionsParPays((p) => ({ ...p, [pays]: options })));
    }
  }, [paysACharger]);

  const modifierReglePays = (id: string, modif: Partial<RegleLivraison>) => {
    sauvegarder(brouillon.map((r) => (r.id === id ? { ...r, ...modif } : r)));
  };

  const definirTransporteurPays = (id: string, valeur: string) => {
    if (valeur === VALEUR_LAPOSTE) modifierReglePays(id, { transporteur: 'laposte', code: '' });
    else modifierReglePays(id, { transporteur: 'sendcloud', code: valeur });
  };

  const ajouterReglePays = () => {
    if (!nouveauPaysCode || !nouveauPaysMoyen) return;
    sauvegarder([
      ...brouillon,
      {
        id: `regle-${Date.now()}-${Math.random()}`,
        moyenExpedition: nouveauPaysMoyen,
        poids: nouveauPaysPoids,
        destination: 'tous',
        transporteur: 'sendcloud',
        code: '',
        pays: nouveauPaysCode,
      },
    ]);
    setNouveauPaysCode('');
    setNouveauPaysMoyen('');
    setNouveauPaysPoids('tous');
    setAjoutPays(false);
  };

  const classeChamp =
    'rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm focus:border-indigo-300 focus:outline-none';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/20" onClick={onFermer}>
      <div
        className="max-h-[85vh] w-full max-w-3xl overflow-y-auto overflow-x-hidden rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Règles de livraison</h2>
          <button type="button" onClick={onFermer} className="text-slate-400 hover:text-slate-700">
            ✕
          </button>
        </div>
        <p className="mb-4 text-sm text-slate-400">
          Chaque ligne est une combinaison réelle de ta boutique (mode de livraison Shopify, poids, destination) —
          choisis le transporteur pour chacune. Une commande dont la combinaison exacte n&apos;a pas de transporteur
          choisi n&apos;est jamais proposée en création automatique.
        </p>

        {erreur && <p className="mb-3 rounded-lg bg-red-50 p-2.5 text-xs font-semibold text-red-700">{erreur}</p>}
        {chargement && <p className="mb-3 text-xs text-slate-400">Chargement…</p>}
        {!chargement && possibilites.length === 0 && (
          <p className="mb-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
            Aucune possibilité trouvée côté Shopify — vérifie la configuration des profils d&apos;expédition.
          </p>
        )}
        {!chargement && optionsFrance.length === 0 && optionsInternational.length === 0 && (
          <p className="mb-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
            Aucune offre Sendcloud trouvée — renseigne d&apos;abord ton adresse expéditeur (ouvre une commande,
            section &quot;Expéditeur&quot;), puis reviens ici.
          </p>
        )}

        <div className="mb-5 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
          <div className="mb-1 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800">Règles par pays</h3>
            {!ajoutPays && (
              <button
                type="button"
                onClick={() => setAjoutPays(true)}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                + Règle pour un pays
              </button>
            )}
          </div>
          <p className="mb-3 text-xs text-slate-500">
            Prioritaires sur les règles générales ci-dessous : une commande vers ce pays avec ce mode de livraison
            utilise ce transporteur. Tant qu&apos;aucun transporteur n&apos;est choisi, c&apos;est la règle générale qui
            s&apos;applique.
          </p>

          {ajoutPays && (
            <div className="mb-3 rounded-lg border border-slate-200 bg-white p-3">
              <div className="mb-2 flex flex-wrap gap-2">
                <select value={nouveauPaysCode} onChange={(e) => setNouveauPaysCode(e.target.value)} className={classeChamp}>
                  <option value="">Pays…</option>
                  {PAYS_REGLES.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.nom}
                    </option>
                  ))}
                </select>
                <select
                  value={nouveauPaysMoyen}
                  onChange={(e) => setNouveauPaysMoyen(e.target.value)}
                  className={`${classeChamp} min-w-[220px] flex-1`}
                >
                  <option value="">Mode de livraison Shopify…</option>
                  {moyensConnus.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <select value={nouveauPaysPoids} onChange={(e) => setNouveauPaysPoids(e.target.value as ClassePoids)} className={classeChamp}>
                  <option value="tous">Tous poids</option>
                  <option value="leger">Léger</option>
                  <option value="lourd">Lourd</option>
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={ajouterReglePays}
                  disabled={!nouveauPaysCode || !nouveauPaysMoyen}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                >
                  Ajouter
                </button>
                <button type="button" onClick={() => setAjoutPays(false)} className="text-xs font-semibold text-slate-500 hover:underline">
                  Annuler
                </button>
              </div>
            </div>
          )}

          {reglesPays.length === 0 && !ajoutPays && <p className="text-xs text-slate-400">Aucune règle par pays pour l&apos;instant.</p>}

          <div className="flex flex-col gap-2">
            {reglesPays.map((r) => {
              const options = optionsParPays[r.pays];
              const valeurActuelle = r.transporteur === 'laposte' ? VALEUR_LAPOSTE : r.code;
              // Code choisi absent des offres chargées (ex. offre retirée) : gardé visible plutôt que
              // de faire croire qu'aucun transporteur n'est choisi.
              const codeInconnu = r.transporteur === 'sendcloud' && r.code && options && !options.some((o) => o.code === r.code);
              return (
                <div key={r.id} className="rounded-lg border border-slate-100 bg-white p-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded-full bg-indigo-100 px-2 py-0.5 font-semibold text-indigo-700">{nomPays(r.pays)}</span>
                    <span className="font-semibold text-slate-700">{r.moyenExpedition}</span>
                    <select
                      value={r.poids}
                      onChange={(e) => modifierReglePays(r.id, { poids: e.target.value as ClassePoids })}
                      className="rounded-full border-0 bg-slate-100 px-2 py-0.5 text-xs text-slate-500 focus:outline-none"
                    >
                      <option value="tous">Tous poids</option>
                      <option value="leger">Léger</option>
                      <option value="lourd">Lourd</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => sauvegarder(brouillon.filter((x) => x.id !== r.id))}
                      className="ml-auto text-slate-300 hover:text-red-500"
                      title="Supprimer cette règle"
                    >
                      ✕
                    </button>
                  </div>
                  <select
                    value={valeurActuelle}
                    onChange={(e) => definirTransporteurPays(r.id, e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                  >
                    <option value={VALEUR_VIDE}>— Transporteur à choisir (règle générale en attendant) —</option>
                    <option value={VALEUR_LAPOSTE}>La Poste — Lettre Verte Suivie ({PRIX_LETTRE_VERTE_SUIVIE_HT.toFixed(2)} € fixe)</option>
                    {codeInconnu && <option value={r.code}>{r.code} (offre introuvable vers ce pays)</option>}
                    {grouperParTransporteur(options ?? []).map(([transporteur, offres]) => (
                      <optgroup key={transporteur} label={transporteur}>
                        {offres.map((o) => (
                          <option key={o.code} value={o.code}>
                            {o.nom} {o.pointRelaisRequis ? '(point relais)' : ''}
                            {o.prix != null ? ` — ${o.prix.value.toFixed(2)} €` : ''} ({o.code})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {!options && <p className="mt-1 text-[11px] text-slate-400">Chargement des offres vers {nomPays(r.pays)}…</p>}
                  {options && options.length === 0 && (
                    <p className="mt-1 text-[11px] text-amber-700">Aucune offre Sendcloud trouvée vers {nomPays(r.pays)}.</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <h3 className="mb-2 text-sm font-bold text-slate-800">Règles générales</h3>
        <div className="mb-4 flex flex-col gap-2">
          {lignes.map((l) => {
            const existante = regleDe(l);
            const valeurActuelle = existante ? (existante.transporteur === 'laposte' ? VALEUR_LAPOSTE : existante.code) : VALEUR_VIDE;
            const parTransporteur = l.destination === 'international' ? parTransporteurInternational : parTransporteurFrance;
            return (
              <div key={l.cle} className="rounded-xl border border-slate-100 p-2.5">
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-slate-700">{l.moyenExpedition}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-500">{LABEL_POIDS[l.poids]}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-500">{LABEL_DESTINATION[l.destination]}</span>
                  {l.manuelle && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-700" title="Vu sur une commande mais absent de la config Shopify actuelle">
                      ajoutée à la main
                    </span>
                  )}
                  {l.manuelle && (
                    <button type="button" onClick={() => supprimerLigneManuelle(l)} className="ml-auto text-slate-300 hover:text-red-500">
                      ✕
                    </button>
                  )}
                </div>
                <select
                  value={valeurActuelle}
                  onChange={(e) => definirTransporteur(l, e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-indigo-300 focus:bg-white focus:outline-none"
                >
                  <option value={VALEUR_VIDE}>— Non configuré (jamais proposée en création) —</option>
                  <option value={VALEUR_LAPOSTE}>La Poste — Lettre Verte Suivie ({PRIX_LETTRE_VERTE_SUIVIE_HT.toFixed(2)} € fixe)</option>
                  {parTransporteur.map(([transporteur, offres]) => (
                    <optgroup key={transporteur} label={transporteur}>
                      {offres.map((o) => (
                        <option key={o.code} value={o.code}>
                          {o.nom} {o.pointRelaisRequis ? '(point relais)' : ''} ({o.code})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            );
          })}
        </div>

        {ajoutManuel ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="mb-2 text-xs font-semibold text-slate-500">
              Pour un mode de livraison vu sur une commande mais absent de la liste ci-dessus (ex. commande créée à la
              main).
            </p>
            <div className="mb-2 flex flex-wrap gap-2">
              <input
                value={nouveauMoyen}
                onChange={(e) => setNouveauMoyen(e.target.value)}
                placeholder="Texte exact du mode de livraison"
                className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-300 focus:outline-none"
              />
              <select
                value={nouveauPoids}
                onChange={(e) => setNouveauPoids(e.target.value as ClassePoids)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm focus:border-indigo-300 focus:outline-none"
              >
                <option value="tous">Tous poids</option>
                <option value="leger">Léger</option>
                <option value="lourd">Lourd</option>
              </select>
              <select
                value={nouvelleDestination}
                onChange={(e) => setNouvelleDestination(e.target.value as ClasseDestination)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm focus:border-indigo-300 focus:outline-none"
              >
                <option value="tous">Toutes destinations</option>
                <option value="france">France</option>
                <option value="international">International</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={ajouterManuelle} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500">
                Ajouter
              </button>
              <button type="button" onClick={() => setAjoutManuel(false)} className="text-xs font-semibold text-slate-500 hover:underline">
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAjoutManuel(true)}
            className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200"
          >
            + Ajouter une possibilité imprévue
          </button>
        )}
      </div>
    </div>
  );
}
