export const routes = { 'GET /projects': (req, db) => db.all('SELECT id, name FROM projects') };
