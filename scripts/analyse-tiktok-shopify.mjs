// Analyse en LECTURE SEULE des commandes TikTok Shop synchronisées dans Shopify (2026-12-11).
// Lancer depuis le dossier du Hub : node scripts/analyse-tiktok-shopify.mjs <fichier-sortie.json>
// Lit .env.local (SHOPIFY_STORE / SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET), n'écrit rien sur Shopify.
import { readFileSync, writeFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const STORE = env.SHOPIFY_STORE;
const sortie = process.argv[2] ?? 'tiktok-shopify.json';

const tok = await (
  await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.SHOPIFY_CLIENT_ID, client_secret: env.SHOPIFY_CLIENT_SECRET }),
  })
).json();
const token = tok.access_token;

const champs = 'id,name,created_at,source_name,tags,total_price,subtotal_price,total_shipping_price_set,shipping_lines,line_items,financial_status,cancelled_at,shipping_address,fulfillments';
let url = `https://${STORE}/admin/api/2025-01/orders.json?status=any&limit=250&created_at_min=2025-10-01T00:00:00Z&fields=${champs}`;
const commandes = [];
while (url) {
  const res = await fetch(url, { headers: { 'X-Shopify-Access-Token': token } });
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 2000));
    continue;
  }
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const data = await res.json();
  for (const o of data.orders) {
    commandes.push({
      nom: o.name,
      date: o.created_at,
      source: o.source_name,
      tags: o.tags,
      total: Number(o.total_price),
      sousTotal: Number(o.subtotal_price),
      port: Number(o.total_shipping_price_set?.shop_money?.amount ?? 0),
      livraison: o.shipping_lines?.[0]?.title ?? null,
      pays: o.shipping_address?.country_code ?? null,
      annulee: Boolean(o.cancelled_at),
      transporteur: o.fulfillments?.[0]?.tracking_company ?? null,
      lignes: (o.line_items ?? []).map((l) => ({ titre: l.title, variante: l.variant_title, sku: l.sku, qte: l.quantity, prix: Number(l.price) })),
    });
  }
  const lien = res.headers.get('link') ?? '';
  const m = lien.match(/<([^>]+)>;\s*rel="next"/);
  url = m ? m[1] : null;
  await new Promise((r) => setTimeout(r, 600));
}
writeFileSync(sortie, JSON.stringify(commandes));
const parSource = {};
for (const c of commandes) parSource[c.source ?? '∅'] = (parSource[c.source ?? '∅'] ?? 0) + 1;
console.log(commandes.length, 'commandes depuis le 2025-10-01 ; par source :', parSource);
