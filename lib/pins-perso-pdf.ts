import {
  PDFDocument,
  StandardFonts,
  appendBezierCurve,
  clip,
  closePath,
  endPath,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';

/** PDF prêt à imprimer des pin's perso, même mise en page que le design Canva « Pin's perso »
 * utilisé jusqu'ici (demande du 2026-12-11) : feuille 10,5 × 29,7 cm, 8 pin's en colonne, anneau
 * noir + photo du client découpée en rond. En plus : le numéro de commande à gauche de chaque
 * pin's. Mesures relevées dans le design Canva (unités Canva = px à 96 dpi → × 0,75 pour des pt). */

const PX = 0.75;
const LARGEUR = 397 * PX;
const HAUTEUR = 1123 * PX;
const PAR_PAGE = 8;
const PREMIER_CENTRE = 81.6 * PX; // depuis le haut
const PAS = 138.1 * PX;
const RAYON_PHOTO = 48.5 * PX;
const RAYON_ANNEAU_EXT = 67.8 * PX;
const EPAISSEUR_ANNEAU = 3.7 * PX;

export type EntreePinPerso = { imageUrl: string; commandeNom: string; rang?: number; total?: number };

function cheminCercle(cx: number, cy: number, r: number) {
  const k = 0.5523 * r;
  return [
    moveTo(cx + r, cy),
    appendBezierCurve(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    appendBezierCurve(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    appendBezierCurve(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    appendBezierCurve(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    closePath(),
  ];
}

/** Lit une photo et renvoie ses octets PNG ou JPEG (ou null si illisible). Côté navigateur :
 * lireImageReduite ci-dessous ; un script Node peut passer un simple fetch. */
export type LecteurImage = (url: string) => Promise<Uint8Array | null>;

async function chargerImage(pdf: PDFDocument, url: string, lire: LecteurImage): Promise<PDFImage | null> {
  try {
    const octets = await lire(url);
    if (!octets) return null;
    if (octets[0] === 0x89 && octets[1] === 0x50) return await pdf.embedPng(octets);
    if (octets[0] === 0xff && octets[1] === 0xd8) return await pdf.embedJpg(octets);
    return null;
  } catch {
    return null;
  }
}

/** Navigateur uniquement : télécharge la photo (le CDN Shopify autorise CORS), la recadre en carré
 * centré et la réduit à 500 px en JPEG. Le rond imprimé fait 2,6 cm : 500 px ≈ 490 dpi, largement
 * assez, et le PDF reste léger (les originaux font ~1 Mo chacun). Le navigateur décode aussi les
 * formats que pdf-lib ne sait pas lire (WebP, AVIF, HEIC sur Safari). */
export const lireImageReduite: LecteurImage = async (url) => {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) return null;
  const bitmap = await createImageBitmap(await res.blob());
  const cote = Math.min(bitmap.width, bitmap.height);
  const taille = Math.min(500, cote);
  const canvas = document.createElement('canvas');
  canvas.width = taille;
  canvas.height = taille;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff'; // fond blanc sous les PNG transparents
  ctx.fillRect(0, 0, taille, taille);
  ctx.drawImage(bitmap, (bitmap.width - cote) / 2, (bitmap.height - cote) / 2, cote, cote, 0, 0, taille, taille);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
};

function dessinerPin(page: PDFPage, indice: number, image: PDFImage | null, legende: string, sousLegende: string | null, police: Awaited<ReturnType<PDFDocument['embedFont']>>) {
  const cx = LARGEUR / 2;
  const cy = HAUTEUR - (PREMIER_CENTRE + indice * PAS);

  // Anneau noir (fond blanc à l'intérieur, comme le SVG du design Canva).
  page.drawCircle({
    x: cx,
    y: cy,
    size: RAYON_ANNEAU_EXT - EPAISSEUR_ANNEAU / 2,
    color: rgb(1, 1, 1),
    borderColor: rgb(0, 0, 0),
    borderWidth: EPAISSEUR_ANNEAU,
  });

  if (image) {
    // Photo en « remplissage » du rond, centrée, découpée par un chemin de détourage circulaire.
    const echelle = Math.max((2 * RAYON_PHOTO) / image.width, (2 * RAYON_PHOTO) / image.height);
    const l = image.width * echelle;
    const h = image.height * echelle;
    page.pushOperators(pushGraphicsState(), ...cheminCercle(cx, cy, RAYON_PHOTO), clip(), endPath());
    page.drawImage(image, { x: cx - l / 2, y: cy - h / 2, width: l, height: h });
    page.pushOperators(popGraphicsState());
  } else {
    page.drawCircle({ x: cx, y: cy, size: RAYON_PHOTO, borderColor: rgb(0.85, 0.1, 0.4), borderWidth: 1, borderDashArray: [3, 3] });
    const t = 'photo à faire';
    page.drawText(t, { x: cx - police.widthOfTextAtSize(t, 7) / 2, y: cy - 3, size: 7, font: police, color: rgb(0.85, 0.1, 0.4) });
  }

  // Numéro de commande à gauche de l'anneau, aligné à droite.
  const bordDroit = cx - RAYON_ANNEAU_EXT - 6;
  const taille = 10;
  page.drawText(legende, { x: bordDroit - police.widthOfTextAtSize(legende, taille), y: cy - (sousLegende ? 1 : 3.5), size: taille, font: police });
  if (sousLegende) {
    page.drawText(sousLegende, { x: bordDroit - police.widthOfTextAtSize(sousLegende, 7), y: cy - 10, size: 7, font: police, color: rgb(0.45, 0.45, 0.45) });
  }
}

/** Construit le PDF (octets) à partir des photos, dans l'ordre donné. */
export async function genererPdfPinsPerso(pins: EntreePinPerso[], lire: LecteurImage = lireImageReduite): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Pin's perso");
  const police = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Une même photo peut sortir plusieurs fois (« Quantité 2 ») : chargée une seule fois.
  const parUrl = new Map<string, ReturnType<typeof chargerImage>>();
  const images = await Promise.all(
    pins.map((p) => {
      if (!parUrl.has(p.imageUrl)) parUrl.set(p.imageUrl, chargerImage(pdf, p.imageUrl, lire));
      return parUrl.get(p.imageUrl)!;
    }),
  );
  let page: PDFPage | null = null;
  pins.forEach((p, i) => {
    if (i % PAR_PAGE === 0) page = pdf.addPage([LARGEUR, HAUTEUR]);
    const sous = p.total && p.total > 1 ? `${p.rang}/${p.total}` : null;
    dessinerPin(page!, i % PAR_PAGE, images[i], p.commandeNom, sous, police);
  });
  return pdf.save();
}
