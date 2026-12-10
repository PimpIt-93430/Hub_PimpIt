'use client';

/** Affiche une propriété de ligne Shopify (personnalisation client). Quand la valeur est une
 * image (ex. « Photo personnalisée » des pin's perso, déposée par le client sur
 * cdn.shopify.com/.../uploads/...), on montre la vignette cliquable + un lien de téléchargement
 * en pleine résolution pour l'impression, au lieu de l'URL brute illisible. */
const REGEX_IMAGE = /^https?:\/\/\S+\.(png|jpe?g|webp|gif|heic)(\?\S*)?$/i;

export function estUrlImage(valeur: string) {
  return REGEX_IMAGE.test(valeur.trim());
}

export default function ProprieteLigne({ nom, valeur }: { nom: string; valeur: string }) {
  if (estUrlImage(valeur)) {
    const url = valeur.trim();
    return (
      <span className="mt-1 flex items-center gap-2">
        <a href={url} target="_blank" rel="noreferrer" title="Ouvrir en grand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={nom}
            className="h-20 w-20 rounded-lg border border-pink-200 bg-white object-contain"
            loading="lazy"
          />
        </a>
        <span className="flex flex-col text-xs">
          <span className="font-bold text-pink-600">{nom}</span>
          <a href={url} download target="_blank" rel="noreferrer" className="text-sky-600 underline">
            Télécharger pour impression
          </a>
        </span>
      </span>
    );
  }
  return (
    <span className="mt-0.5 block font-bold text-pink-600">
      {nom} : {valeur}
    </span>
  );
}
