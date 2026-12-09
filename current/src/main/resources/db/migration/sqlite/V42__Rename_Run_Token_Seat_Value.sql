-- V42: the run token's stored seat value becomes 'orchestrator' (it was 'coordinator'), the name of the reserved note owner.
--
-- Five columns hold the value: run_seats.seat, notes.seat, notes.owner_seat, decision_requests.raised_by_seat and
-- decision_requests.answered_seat. events.seat and call_log.seat are append-only history and keep what they recorded.
--
-- Step A first: a 4.x schema could declare a member seat named 'orchestrator' (only an advisory refused nothing), so such a
-- member row (one with an item) and the attribution its token wrote become 'orchestrator-legacy'. In 4.x every 'orchestrator'
-- value in these columns is a member token's, since the run token's value was 'coordinator'. Step B then renames every
-- 'coordinator' value, all of them the run token's (4.x refused 'coordinator' as an item seat). Step C moves the partial unique
-- index that bounds a run to one active run-token row onto the new literal.
--
-- Data and one index only: no table, column, CHECK, trigger or foreign key changes, and no FTS trigger fires (the notes
-- triggers fire on body updates only). Versions are not bumped: attribution and ownership are not state changes. Do not replay
-- this file by hand: a second step A would move the migrated run-token attribution in notes and decision_requests aside.

UPDATE run_seats SET seat = 'orchestrator-legacy' WHERE seat = 'orchestrator' AND item_id IS NOT NULL;
UPDATE notes SET seat = 'orchestrator-legacy' WHERE seat = 'orchestrator';
UPDATE notes SET owner_seat = 'orchestrator-legacy' WHERE owner_seat = 'orchestrator';
UPDATE decision_requests SET raised_by_seat = 'orchestrator-legacy' WHERE raised_by_seat = 'orchestrator';
UPDATE decision_requests SET answered_seat = 'orchestrator-legacy' WHERE answered_seat = 'orchestrator';

UPDATE run_seats SET seat = 'orchestrator' WHERE seat = 'coordinator';
UPDATE notes SET seat = 'orchestrator' WHERE seat = 'coordinator';
UPDATE notes SET owner_seat = 'orchestrator' WHERE owner_seat = 'coordinator';
UPDATE decision_requests SET raised_by_seat = 'orchestrator' WHERE raised_by_seat = 'coordinator';
UPDATE decision_requests SET answered_seat = 'orchestrator' WHERE answered_seat = 'coordinator';

DROP INDEX uq_run_seats_coordinator;
CREATE UNIQUE INDEX uq_run_seats_orchestrator ON run_seats(run_id) WHERE seat = 'orchestrator' AND status = 'active';
