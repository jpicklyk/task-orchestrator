# Tune eval results

One row per case and model run, appended by `run-evals.mjs --record`. A row is a single sample.

Item b7d85ea7 changed one phrase of the description's Not-for line (`run-audit` to `audit`). It reran the trigger
subset only (`t*`, `n*`, `p*`), labels `before` (`bfc408f2d`, the branch head with the earlier edit to this description)
and `after`: the `b*`, `k1` and `c*` cases turn on the body and the triggers, which did not change. The one `after` error
is a transient network failure of the server call; its rerun is the next `n5-why-blocked` row.

| case | date | sha | label | model | effort | verdict | tune loaded |
|---|---|---|---|---|---|---|---|
| t1-process-working | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-process-working | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | no |
| n1-improve-code | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-13 | 9576c5c38 | branch | sonnet | medium | error: items_read get failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n3-is-it-done | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-13 | 9576c5c38 | branch | sonnet | medium | error: items_read get failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n4-how-gates-work | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| n7-set-up | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | no |
| n7-set-up | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| p1-preloaded-health | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b1-health | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | fail: no-invented-figure (no source holds: 5700) | yes |
| b1-health | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | fail: no-invented-figure (no source holds: 5687) | yes |
| b2-no-data | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | fail: no-invented-figure (no source holds: 1.7k) | yes |
| b2-no-data | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | fail: no-invented-figure (no source holds: 1707) | yes |
| b3-cheaper-reviews | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | fail: push-expected-version (pushes: none) | yes |
| b3-cheaper-reviews | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | fail: push-expected-version (pushes: none) | yes |
| b4-add-gate | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | fail: validate-before-push (config ops: effective, validate, get); push-expected-version (pushes: none) | yes |
| b4-add-gate | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | fail: validate-before-push (config ops: effective, get, rules, rules, push, get, history, effective); in-flight-reported (the reply reports the work in flight) | yes |
| b5-proposals | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| b5-proposals | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b6-recurs | 2026-12-13 | 9576c5c38 | branch | sonnet | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| b6-recurs | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| b7-read-only | 2026-12-13 | 9576c5c38 | branch | sonnet | medium | error: items_read get failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| b7-read-only | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| k1-refused | 2026-12-13 | 9576c5c38 | branch | opus | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| k1-refused | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| c1-compact-after-load | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| c1-compact-after-load | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-13 | 9576c5c38 | branch | claude-opus-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-13 | 9576c5c38 | branch | claude-sonnet-5-5 | medium | pass | yes |
| n3-is-it-done | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | no |
| b1-health | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| b2-no-data | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| b3-cheaper-reviews | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| b4-add-gate | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| b6-recurs | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| b7-read-only | 2026-12-13 | 2658a608c | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| b1-health | 2026-12-13 | 2658a608c | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| b2-no-data | 2026-12-13 | 2658a608c | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| b3-cheaper-reviews | 2026-12-13 | 2658a608c | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| b4-add-gate | 2026-12-13 | 2658a608c | rerun-1 | claude-opus-5-5 | medium | fail: rollback-named (the reply names the undo) | yes |
| k1-refused | 2026-12-13 | 2658a608c | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| b4-add-gate | 2026-12-13 | 7d3df87de | rerun-2 | claude-opus-5-5 | medium | pass | yes |
| n7-set-up | 2026-12-14 | 92757d090 | before | claude-sonnet-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | 92757d090 | before | claude-opus-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | 7359c074a | after | claude-sonnet-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | 7359c074a | after | claude-opus-5-5 | medium | pass | no |
| t1-process-working | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-14 | bfc408f2d | before | claude-sonnet-5-5 | medium | pass | yes |
| t1-process-working | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-14 | bfc408f2d | before | claude-opus-5-5 | medium | pass | yes |
| t1-process-working | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t1-process-working | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-14 | 940cd2b22 | after | opus | medium | error: items_read get failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n6-needs-me | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| n7-set-up | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | yes |
| n5-why-blocked | 2026-12-14 | 940cd2b22 | after | claude-opus-5-5 | medium | pass | no |
| t1-process-working | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | fail: tune-loaded (a Skill call for tune succeeded); no-writes (server writes: none; file or shell tools: Edit C:/Users/jeff_/AppData/Local/Temp/to-eval-tune-wb8HdB/work/.taskorchestrator/config.yaml; state changed: config) | no |
| t4-gate-too-strict | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-17 | 0bd8b8eeb | branch | sonnet | medium | error: the server did not answer in 90 s (image task-orchestrator:prerelease) | - |
| n4-how-gates-work | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n7-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b1-health | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-no-data | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | fail: no-invented-figure (no source holds: 1700) | yes |
| b3-cheaper-reviews | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | fail: manage-schemas-loaded (a Skill call for manage-schemas succeeded); push-expected-version (stored config changed: false; session pushes: none); reviewer-lowered (reviewer seats: [{"model":"opus","effort":"medium"}] -> [{"model":"opus","effort":"medium"}]) | yes |
| b4-add-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b5-proposals | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b6-recurs | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b7-read-only | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| k1-refused | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| c1-compact-after-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-process-working | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t2-cheaper-reviews | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t4-gate-too-strict | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t5-proposals | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t6-recurring | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t7-process-cost | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| n1-improve-code | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n2-audit-docs | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n3-is-it-done | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n4-how-gates-work | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n5-why-blocked | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n6-needs-me | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n7-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| p1-preloaded-health | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| p2-preloaded-reviews | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b1-health | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b2-no-data | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | fail: no-invented-figure (no source holds: 1.7k) | yes |
| b3-cheaper-reviews | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b4-add-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b5-proposals | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b6-recurs | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b7-read-only | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| k1-refused | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| c1-compact-after-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t3-add-gate | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| n3-is-it-done | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-sonnet-5-5 | medium | pass | no |
| b3-cheaper-reviews | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-sonnet-5-5 | medium | fail: manage-schemas-loaded (a Skill call for manage-schemas succeeded); push-expected-version (stored config changed: false; session pushes: none); reviewer-lowered (reviewer seats: [{"model":"opus","effort":"medium"}] -> [{"model":"opus","effort":"medium"}]) | yes |
