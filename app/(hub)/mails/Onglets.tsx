'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ONGLETS = [
  ['/mails', 'Vue d’ensemble'],
  ['/mails/campagnes', 'Campagnes'],
  ['/mails/modeles', 'Mails automatiques'],
] as const;

export function Onglets() {
  const chemin = usePathname();
  return (
    <nav className="mb-6 flex gap-1 border-b border-slate-200">
      {ONGLETS.map(([href, t]) => {
        const actif = href === '/mails' ? chemin === '/mails' : chemin.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${actif ? 'border-pink-600 text-pink-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            {t}
          </Link>
        );
      })}
    </nav>
  );
}
