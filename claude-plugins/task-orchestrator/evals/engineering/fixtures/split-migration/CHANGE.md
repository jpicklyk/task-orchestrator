# Order statuses

- Order status moves from the free-text `orders.status` column to `orders.status_id`, referencing a new `statuses` table. The old column may be dropped only once the new code has run in production and the backfill has been checked there.
- The CSV export writes dates as ISO 8601.
- The invoice footer shows the support address.
