'use client';

import { forwardRef, useImperativeHandle, useRef } from 'react';

/** Éditeur visuel d'un mail (2026-12-18) : le mail s'affiche tel quel et on clique dedans pour
 * changer les textes (iframe en designMode). Les repères de la boucle des articles sont protégés
 * dans des commentaires HTML, sinon le navigateur les sortirait des tableaux en lisant la page. */

export type EditeurRef = { lire: () => string };

const proteger = (h: string) => h.replace(/\{\{([#/]articles)\}\}/g, '<!--{{$1}}-->');
const liberer = (h: string) => h.replace(/<!--\{\{([#/]articles)\}\}-->/g, '{{$1}}');

export const EditeurMail = forwardRef<EditeurRef, { html: string; modifiable?: boolean; hauteur?: number }>(function EditeurMail(
  { html, modifiable = true, hauteur = 640 },
  ref,
) {
  const cadre = useRef<HTMLIFrameElement>(null);
  useImperativeHandle(ref, () => ({
    lire: () => {
      const doc = cadre.current?.contentDocument;
      if (!doc?.documentElement) return html;
      doc.designMode = 'off';
      const sortie = `<!DOCTYPE html>\n${liberer(doc.documentElement.outerHTML)}`;
      if (modifiable) doc.designMode = 'on';
      return sortie;
    },
  }));
  return (
    <iframe
      ref={cadre}
      title="mail"
      srcDoc={proteger(html)}
      onLoad={() => {
        const doc = cadre.current?.contentDocument;
        if (doc && modifiable) doc.designMode = 'on';
      }}
      style={{ height: hauteur }}
      className="w-full rounded-xl border border-slate-200 bg-white"
    />
  );
});
