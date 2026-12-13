import { pageOrders } from './orders.js';

export function exportCsv(db, accountId, out) {
  const all = [];
  let cursor = 0;
  do {
    const page = pageOrders(db, accountId, cursor);
    all.push(...page.rows);
    cursor = page.next;
  } while (cursor !== null);
  out.write(['id,total', ...all.map((o) => `${o.id},${o.totalCents}`)].join('\n'));
}
