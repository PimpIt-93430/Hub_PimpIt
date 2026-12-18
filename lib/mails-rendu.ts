import { createHash } from 'node:crypto';

/** Remplissage des modèles de mails du Hub (2026-12-18, copie de Brevo).
 *
 * Repères utilisables dans le sujet et le HTML d'un modèle ou d'une campagne :
 *   {{prenom}}  {{desinscription}}  {{code}}  {{panier_url}}  {{boutique}}
 * et, pour les articles d'un panier abandonné (3 au plus) :
 *   {{#articles}} … {{nom}} {{prix}} {{image}} {{url}} … {{/articles}}
 * Les valeurs sont échappées : un prénom ne peut pas injecter de HTML. */

export type ArticleMail = { nom: string; prix: string; image: string; url: string };
export type VariablesMail = Record<string, string | null | undefined>;

const ECHAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const echapper = (s: string) => s.replace(/[&<>"']/g, (c) => ECHAP[c]);

export function remplir(modele: string, v: VariablesMail, articles: ArticleMail[] = [], html = true) {
  const e = html ? echapper : (s: string) => s;
  const avecArticles = modele.replace(/\{\{#articles\}\}([\s\S]*?)\{\{\/articles\}\}/g, (_, bloc: string) =>
    articles
      .slice(0, 3)
      .map((a) => bloc.replace(/\{\{\s*(nom|prix|image|url)\s*\}\}/g, (_m, k: keyof ArticleMail) => e(String(a[k] ?? ''))))
      .join(''),
  );
  return avecArticles.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => (k in v ? e(v[k] ?? '') : m));
}

/** Version texte (exigée à côté du HTML pour la délivrabilité). */
export function texteDe(html: string) {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, t: string) => `${t.replace(/<[^>]+>/g, '').trim()} (${href})`)
    .replace(/<br\s*\/?>|<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

/* -------------------------------------------------- conversion depuis Brevo */

/** Images Brevo recopiées sur Shopify (Contenu > Fichiers) le 2026-12-18 : elles restent en ligne
 * quand le compte Brevo sera fermé. */
const CDN = 'https://cdn.shopify.com/s/files/1/0575/8284/6117/files/';
const IMAGES_BREVO: Record<string, string> = {
  '6a2ad0151469013877b19112.png': `${CDN}6a2ad0151469013877b19112.png?v=1797613071`,
  '6a2ad01fa1b239c61013cd28.png': `${CDN}6a2ad01fa1b239c61013cd28.png?v=1797613072`,
  '6a2ad028eeda6bbea82a532f.png': `${CDN}6a2ad028eeda6bbea82a532f.png?v=1797613072`,
  '6ac66e8bd472201e5e849eed.png': `${CDN}6ac66e8bd472201e5e849eed.png?v=1797613072`,
  '6ac66e99d472201e5e849ef4.png': `${CDN}6ac66e99d472201e5e849ef4.png?v=1797613073`,
  '6ac66e9559c336b190d65d07.jpg': `${CDN}6ac66e9559c336b190d65d07.jpg?v=1797613073`,
  '6ac66e9c59c336b190d65d10.png': `${CDN}6ac66e9c59c336b190d65d10.png?v=1797613074`,
  '6a27e18a8914d125514d9439.png': `${CDN}6a27e18a8914d125514d9439.png?v=1797613073`,
};
/** Logo intégré directement dans le HTML des mails « panier abandonné » (illisible pour Gmail). */
const IMAGES_INTEGREES: Record<string, string> = {
  '371372e80754a857942de3dfcfcfb98ec0eef8e7cf18dcd07adff3a121c2a65e': `${CDN}mail-brevo-1.png?v=1797613074`,
};

/** Traduit un modèle Brevo (repères Brevo/Django) en modèle Hub et remplace ses images. */
export function convertirBrevo(html: string) {
  return html
    .replace(/https:\/\/img\.mailinblue\.com\/[^"')\s]*\/([^/"')\s]+)/g, (m, nom: string) => IMAGES_BREVO[nom] ?? m)
    .replace(/data:image\/(?:png|jpe?g|gif);base64,[A-Za-z0-9+/=]+/g, (m) => {
      const u = IMAGES_INTEGREES[createHash('sha256').update(m).digest('hex')];
      return u ?? m;
    })
    .replace(/\{\{\s*unsubscribe\s*\}\}/g, '{{desinscription}}')
    .replace(/\{\{\s*contact\.(?:FIRSTNAME|PRENOM)[^}]*\}\}/g, '{{prenom}}')
    .replace(/\{\{\s*first_name[^}]*\}\}/g, '{{prenom}}')
    .replace(/\{\{\s*params\.url\s*\}\}/g, '{{panier_url}}')
    .replace(/\{%\s*for item in params\.items[^%]*%\}/g, '{{#articles}}')
    .replace(/\{%\s*endfor\s*%\}/g, '{{/articles}}')
    .replace(/\{\{\s*item\.(?:url|product_id)\s*\}\}/g, '{{url}}')
    .replace(/\{\{\s*item\.image\s*\}\}/g, '{{image}}')
    .replace(/\{\{\s*item\.price[^}]*\}\}/g, '{{prix}}')
    .replace(/\{\{\s*item\.name[^}]*\}\}/g, '{{nom}}')
    .replace(/\{\{\s*organization\.name\s*\}\}/g, 'Pimp-It')
    .replace(/\{\{\s*organization\.full_address\s*\}\}/g, '');
}
