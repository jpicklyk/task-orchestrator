export function listPapers(db) {
  return db.all('SELECT id, title, author_email FROM papers ORDER BY id');
}
