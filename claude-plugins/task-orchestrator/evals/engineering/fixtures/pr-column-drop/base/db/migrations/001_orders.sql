CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  total_cents INTEGER NOT NULL,
  notes TEXT,
  legacy_notes TEXT
);
