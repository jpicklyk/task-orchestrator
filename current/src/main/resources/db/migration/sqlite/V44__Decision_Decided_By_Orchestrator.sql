-- V44: lets decision_requests.answer_decided_by hold 'orchestrator' (an orchestrator's own answer).
--
-- The only change is one column CHECK: V39 declared answer_decided_by IN ('user', 'director'), and SQLite cannot alter a CHECK,
-- so the table is rebuilt: create the new table, copy every row with its rowid, drop the old one, rename, recreate the indexes.
-- Foreign keys are off on Flyway's connection, so the drop cascades nothing. Nothing references decision_requests (runs
-- .pause_decision_id has no foreign key) and it has no trigger, view or FTS table, so nothing else needs recreating.
-- Rows are copied unchanged: no backfill, no transformation, and every existing row satisfies the wider CHECK.
-- Forward-only: a server older than V44 refuses a database that is ahead of it.
-- Column order, defaults, other CHECKs, foreign keys and indexes are those of V36 and V39.

CREATE TABLE decision_requests_new (
    id                  BLOB    PRIMARY KEY NOT NULL,
    root_id             BLOB    NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    run_id              BLOB,
    item_id             BLOB    REFERENCES work_items(id) ON DELETE CASCADE,
    class               TEXT    NOT NULL CHECK (length(class) BETWEEN 1 AND 64),
    answerers           TEXT    NOT NULL CHECK (answerers IN ('human-only', 'director-or-human', 'any-actor')),
    severity            TEXT    NOT NULL CHECK (severity IN ('high', 'normal', 'low')),
    status              TEXT    NOT NULL CHECK (status IN ('open', 'acknowledged', 'answered', 'withdrawn')),
    dedupe_key          TEXT    NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 128),
    scope_key           TEXT    NOT NULL CHECK (length(scope_key) BETWEEN 1 AND 36),
    question            TEXT    NOT NULL CHECK (length(question) BETWEEN 1 AND 500),
    options             TEXT    NOT NULL,
    recommended         TEXT    CHECK (recommended IS NULL OR length(recommended) <= 32),
    links               TEXT,
    context             TEXT    CHECK (context IS NULL OR length(context) <= 1000),
    raised_by_id        TEXT    NOT NULL,
    raised_by_kind      TEXT    NOT NULL,
    raised_by_seat      TEXT,
    raised_at           TEXT    NOT NULL CHECK (length(raised_at) = 23),
    expires_at          TEXT    CHECK (expires_at IS NULL OR length(expires_at) = 23),
    on_expiry           TEXT    NOT NULL CHECK (on_expiry IN ('escalate')),
    ack_by_id           TEXT,
    ack_by_kind         TEXT,
    ack_at              TEXT    CHECK (ack_at IS NULL OR length(ack_at) = 23),
    answer_option       TEXT    CHECK (answer_option IS NULL OR length(answer_option) <= 32),
    answer_text         TEXT    CHECK (answer_text IS NULL OR length(answer_text) <= 1000),
    answer_rationale    TEXT    CHECK (answer_rationale IS NULL OR length(answer_rationale) <= 1000),
    answered_by_id      TEXT,
    answered_by_kind    TEXT,
    answered_by_proof   TEXT,
    answered_host       TEXT,
    answered_session_id TEXT,
    answered_run_id     BLOB,
    answered_seat       TEXT,
    answered_profile    TEXT,
    answered_at         TEXT    CHECK (answered_at IS NULL OR length(answered_at) = 23),
    after_expiry        INTEGER NOT NULL DEFAULT 0 CHECK (after_expiry IN (0, 1)),
    version             INTEGER NOT NULL DEFAULT 1,
    waiting_on          TEXT    CHECK (waiting_on IS NULL OR waiting_on IN ('director', 'user')),
    waiting_reason      TEXT    CHECK (waiting_reason IS NULL OR length(waiting_reason) BETWEEN 1 AND 500),
    answer_decided_by   TEXT    CHECK (answer_decided_by IS NULL OR answer_decided_by IN ('user', 'director', 'orchestrator')),
    answer_basis        TEXT    CHECK (answer_basis IS NULL OR answer_basis IN ('autonomy', 'delegation', 'relayed')),
    answer_relayed      INTEGER CHECK (answer_relayed IS NULL OR answer_relayed IN (0, 1)),
    answer_within_autonomy INTEGER CHECK (answer_within_autonomy IS NULL OR answer_within_autonomy IN (0, 1)),
    answer_links        TEXT,
    CHECK (
        (status = 'answered' AND answered_at IS NOT NULL AND answered_by_id IS NOT NULL)
        OR (status <> 'answered' AND answered_at IS NULL AND answered_by_id IS NULL)
    )
);

INSERT INTO decision_requests_new (rowid, id, root_id, run_id, item_id, class, answerers, severity, status, dedupe_key, scope_key, question, options, recommended, links, context, raised_by_id, raised_by_kind, raised_by_seat, raised_at, expires_at, on_expiry, ack_by_id, ack_by_kind, ack_at, answer_option, answer_text, answer_rationale, answered_by_id, answered_by_kind, answered_by_proof, answered_host, answered_session_id, answered_run_id, answered_seat, answered_profile, answered_at, after_expiry, version, waiting_on, waiting_reason, answer_decided_by, answer_basis, answer_relayed, answer_within_autonomy, answer_links)
SELECT rowid, id, root_id, run_id, item_id, class, answerers, severity, status, dedupe_key, scope_key, question, options, recommended, links, context, raised_by_id, raised_by_kind, raised_by_seat, raised_at, expires_at, on_expiry, ack_by_id, ack_by_kind, ack_at, answer_option, answer_text, answer_rationale, answered_by_id, answered_by_kind, answered_by_proof, answered_host, answered_session_id, answered_run_id, answered_seat, answered_profile, answered_at, after_expiry, version, waiting_on, waiting_reason, answer_decided_by, answer_basis, answer_relayed, answer_within_autonomy, answer_links FROM decision_requests;

DROP TABLE decision_requests;
ALTER TABLE decision_requests_new RENAME TO decision_requests;

CREATE UNIQUE INDEX uq_decision_requests_key ON decision_requests(root_id, scope_key, dedupe_key) WHERE status <> 'withdrawn';
CREATE INDEX idx_decision_requests_run_status ON decision_requests(run_id, status);
CREATE INDEX idx_decision_requests_item ON decision_requests(item_id);
CREATE INDEX idx_decision_requests_root_status_severity ON decision_requests(root_id, status, severity);
