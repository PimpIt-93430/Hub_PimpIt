// Dépenses par fournisseur et par mois depuis Qonto — LECTURE SEULE (2026-12-11).
// node scripts/analyse-depenses-qonto.mjs <sortie.json>   (depuis le dossier du Hub, lit .env.local)
import { readFileSync, writeFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const auth = `${env.QONTO_LOGIN}:${env.QONTO_SECRET_KEY}`;
const api = async (chemin) => {
  for (;;) {
    const r = await fetch(`https://thirdparty.qonto.com/v2${chemin}`, { headers: { Authorization: auth } });
    if (r.status === 429) {
      await new Promise((s) => setTimeout(s, 1500));
      continue;
    }
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    return r.json();
  }
};

const { bank_accounts } = await api('/bank_accounts?per_page=100');
const lignes = [];
for (const compte of bank_accounts) {
  let page = 1;
  for (;;) {
    const d = await api(
      `/transactions?bank_account_id=${compte.id}&settled_at_from=2025-09-01T00:00:00Z&per_page=100&page=${page}&status[]=completed`,
    );
    for (const t of d.transactions) {
      lignes.push({
        date: t.settled_at ?? t.emitted_at,
        sens: t.side,
        montant: Number(t.amount),
        libelle: t.label,
        type: t.operation_type,
        categorie: t.category ?? t.cashflow_category?.name ?? null,
      });
    }
    if (!d.meta?.next_page) break;
    page = d.meta.next_page;
  }
}
writeFileSync(process.argv[2] ?? 'qonto.json', JSON.stringify(lignes));
console.log(lignes.length, 'transactions');
