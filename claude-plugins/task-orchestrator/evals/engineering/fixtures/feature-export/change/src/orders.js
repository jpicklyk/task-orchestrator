const PAGE = 100;

export function pageOrders(db, accountId, cursor = 0) {
  const rows = db.orders.filter((o) => o.accountId === accountId && o.id > cursor).slice(0, PAGE);
  return { rows, next: rows.length === PAGE ? rows.at(-1).id : null };
}
