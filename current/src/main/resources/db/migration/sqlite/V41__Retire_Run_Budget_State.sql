-- V41: retire the 4.0.0 run token and cost budget state (5.0 removes the run-budget decision class and the budget
-- pause reason).
--
-- runs: a run paused for the run budget (pause_reason 'budget') becomes a manual pause with no pause decision, so a
-- director or a human resumes or closes it, as the run-budget answers extend and stop did. A row in any other status
-- that still carries 'budget' loses the reason (only a paused run has one). Its version goes up by one.
--
-- decision_requests: a run-budget decision still pending (open or acknowledged) is withdrawn and its routing cleared,
-- as a withdraw does; its version goes up by one. No decision.withdrawn event is recorded for it. Answered and withdrawn
-- run-budget rows are history and stay as they are.
--
-- Data only: no table, column, CHECK, index, trigger or foreign key changes, so the runs CHECK still admits 'budget'
-- (nothing writes it any more). Each UPDATE touches only rows that still hold the retired state, so a second run
-- changes nothing.

UPDATE runs
SET pause_reason      = CASE WHEN status = 'paused' THEN 'manual' ELSE NULL END,
    pause_decision_id = NULL,
    version           = version + 1
WHERE pause_reason = 'budget';

UPDATE decision_requests
SET status         = 'withdrawn',
    waiting_on     = NULL,
    waiting_reason = NULL,
    version        = version + 1
WHERE class = 'run-budget'
  AND status IN ('open', 'acknowledged');
