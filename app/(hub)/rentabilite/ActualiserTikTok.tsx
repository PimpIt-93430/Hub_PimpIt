'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { EtatMajRapide } from '@/lib/tiktok';

import { etapeMajTikTokAction } from './actions';

/** À l'ouverture de la page, récupère les dernières commandes TikTok (seulement ce qui a changé depuis le dernier passage, cf. majRapideTikTok — pas « Mettre à jour
 * l'historique » sur TikTok — Analyse), puis recharge les chiffres. La page s'affiche tout de suite
 * avec ce qui est déjà importé. */
export default function ActualiserTikTok() {
  const router = useRouter();
  const lance = useRef(false);
  const [etat, setEtat] = useState<'encours' | 'ok' | 'erreur'>('encours');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (lance.current) return;
    lance.current = true;
    (async () => {
      try {
        let e: EtatMajRapide | null = null;
        for (let i = 0; i < 60; i++) {
          const r = await etapeMajTikTokAction(e);
          if (r.termine) break;
          e = r.etat;
        }
        setEtat('ok');
        router.refresh();
      } catch (err) {
        setEtat('erreur');
        setMessage(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [router]);

  if (etat === 'encours') return <span className="text-xs text-slate-400">⟳ Récupération des dernières commandes TikTok…</span>;
  if (etat === 'erreur') return <span className="text-xs text-red-600">TikTok pas mis à jour : {message}</span>;
  return <span className="text-xs text-emerald-600">✓ TikTok à jour</span>;
}
