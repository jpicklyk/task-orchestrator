-- V43: one row per RELATES_TO pair. RELATES_TO has no direction, and the service rejects a reverse duplicate, but rows
-- stored before that rule may hold both a -> b and b -> a. Keep the row with the earliest created_at (a tie goes to the
-- smaller id) and delete its reverse twin.
--
-- Data only: no table, column, index or constraint changes. BLOCKS rows (a mutual pair is legal) and a lone RELATES_TO
-- row are untouched. No event is written; earlier dependency.added events stay as history. Idempotent: afterwards no
-- RELATES_TO row has a reverse twin. One-way: back the file up before upgrading.
DELETE FROM dependencies
WHERE type = 'RELATES_TO'
  AND EXISTS (
    SELECT 1 FROM dependencies k
    WHERE k.type = 'RELATES_TO'
      AND k.from_item_id = dependencies.to_item_id
      AND k.to_item_id = dependencies.from_item_id
      AND (k.created_at < dependencies.created_at
           OR (k.created_at = dependencies.created_at AND k.id < dependencies.id))
  );
