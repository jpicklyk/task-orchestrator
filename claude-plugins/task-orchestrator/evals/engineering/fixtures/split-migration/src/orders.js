export const openOrders = (db) => db.all("SELECT * FROM orders WHERE status = 'open'");
