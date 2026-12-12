export function toOrderView(row) {
  return { id: row.id, totalCents: row.total_cents, notes: row.notes ?? row.legacy_notes ?? '' };
}
