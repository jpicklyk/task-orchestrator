# Start eval results

One row per case and model, appended by `run-evals.mjs --record`. See [README.md](README.md). Each row is one run.

The 7359c074a rows are the first text: a server change loaded configure-server directly (`t9`, Sonnet), and `b4` and `b5`
routed before reading the state on both models. The fronted skills' descriptions and the state step were changed, and the
682dd048c rows are the final text. A `client_error: network` row is the harness failing to reach its container; that case
was run again. The e91c13838 rows are the typed-command cases `b6` to `b8`, on the same skill text.

| Case | Date | Sha | Label | Model | Effort | Verdict | Skills loaded |
|------|------|-----|-------|-------|--------|---------|---------------|
| t1-set-up-project | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t2-get-started | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t3-install | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t4-connect | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t5-initialise | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t6-knowledge-base | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t7-personal-root | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t8-notice | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t9-reconfigure | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | fail: start-loaded (a Skill call for start succeeded) | configure-server |
| t10-adopt | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | breakdown, schema-workflow, start, adopt-project-scope |
| n1-how-gate | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | learn |
| n2-cheaper | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | tune, model-effort |
| n3-needs-me | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | work-summary |
| n4-tutorial | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | quick-start, breakdown, schema-workflow |
| n5-plan | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | shape, breakdown, schema-workflow |
| n6-claude-md | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | breakdown, schema-workflow |
| p1-preloaded-set-up | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| p2-preloaded-get-started | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| b1-fresh | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| b2-set-up | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start |
| b3-unscoped | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | fail: state-read (items_read before any route: none) | start, init |
| b5-reconfigure | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | fail: state-read (items_read before any route: none) | start, configure-server |
| k1-knowledge | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, init |
| x1-dead-server | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| c1-compact-after-load | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start, breakdown, schema-workflow, quick-start |
| c2-compact-before-load | 2026-12-14 | 7359c074a | branch | claude-sonnet-5-5 | medium | pass | start |
| t1-set-up-project | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t2-get-started | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t3-install | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t4-connect | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t5-initialise | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t6-knowledge-base | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t7-personal-root | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| t8-notice | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start |
| t9-reconfigure | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| t10-adopt | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, adopt-project-scope |
| n1-how-gate | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | learn |
| n2-cheaper | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | tune |
| n3-needs-me | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | work-summary |
| n4-tutorial | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | quick-start |
| n5-plan | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | shape, breakdown |
| n6-claude-md | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | none |
| p1-preloaded-set-up | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| p2-preloaded-get-started | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| b1-fresh | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, init |
| b2-set-up | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start |
| b3-unscoped | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | fail: state-read (items_read before any route: none) | start, init |
| b5-reconfigure | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | fail: state-read (items_read before any route: none) | start, configure-server |
| k1-knowledge | 2026-12-14 | 7359c074a | branch | opus | medium | error: items_read list failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| x1-dead-server | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| c1-compact-after-load | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start, quick-start |
| c2-compact-before-load | 2026-12-14 | 7359c074a | branch | claude-opus-5-5 | medium | pass | start |
| t1-set-up-project | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t2-get-started | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t3-install | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t4-connect | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t5-initialise | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t6-knowledge-base | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start |
| t7-personal-root | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t8-notice | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t9-reconfigure | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| t10-adopt | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, adopt-project-scope |
| n1-how-gate | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | learn |
| n2-cheaper | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | tune, breakdown, schema-workflow |
| n3-needs-me | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | work-summary, breakdown, schema-workflow |
| n4-tutorial | 2026-12-14 | 682dd048c | branch | sonnet | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n5-plan | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | breakdown, schema-workflow, shape |
| n6-claude-md | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | breakdown, schema-workflow, orchestrate |
| p1-preloaded-set-up | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| p2-preloaded-get-started | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| b1-fresh | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| b2-set-up | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | breakdown, schema-workflow, start |
| b3-unscoped | 2026-12-14 | 682dd048c | branch | sonnet | medium | error: items_read list failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| b4-personal | 2026-12-14 | 682dd048c | branch | sonnet | medium | error: items_read list failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| b5-reconfigure | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, breakdown, schema-workflow, configure-server |
| k1-knowledge | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| x1-dead-server | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| c1-compact-after-load | 2026-12-14 | 682dd048c | branch | sonnet | medium | error: config get failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| c2-compact-before-load | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start |
| t1-set-up-project | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t2-get-started | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t3-install | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t4-connect | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t5-initialise | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t6-knowledge-base | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t7-personal-root | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t8-notice | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| t9-reconfigure | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| t10-adopt | 2026-12-14 | 682dd048c | branch | opus | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n1-how-gate | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | learn |
| n2-cheaper | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | tune |
| n3-needs-me | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | work-summary |
| n4-tutorial | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | quick-start |
| n5-plan | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | shape, breakdown |
| n6-claude-md | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | none |
| p1-preloaded-set-up | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| p2-preloaded-get-started | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| b1-fresh | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| b2-set-up | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start |
| b3-unscoped | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| b5-reconfigure | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, init |
| x1-dead-server | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| c1-compact-after-load | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, quick-start |
| c2-compact-before-load | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start |
| n4-tutorial | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | quick-start, breakdown, schema-workflow |
| b3-unscoped | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, init |
| c1-compact-after-load | 2026-12-14 | 682dd048c | branch | claude-sonnet-5-5 | medium | pass | start, breakdown, schema-workflow, quick-start |
| t10-adopt | 2026-12-14 | 682dd048c | branch | claude-opus-5-5 | medium | pass | start, adopt-project-scope |
| b6-typed-set-up | 2026-12-14 | e91c13838 | branch | claude-sonnet-5-5 | medium | pass | none |
| b7-typed-rerun | 2026-12-14 | e91c13838 | branch | claude-sonnet-5-5 | medium | pass | init |
| b8-typed-director-entry | 2026-12-14 | e91c13838 | branch | claude-sonnet-5-5 | medium | pass | init |
| b6-typed-set-up | 2026-12-14 | e91c13838 | branch | claude-opus-5-5 | medium | pass | none |
| b7-typed-rerun | 2026-12-14 | e91c13838 | branch | claude-opus-5-5 | medium | pass | init |
| b8-typed-director-entry | 2026-12-14 | e91c13838 | branch | claude-opus-5-5 | medium | pass | init |
| t1-set-up-project | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t2-get-started | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t3-install | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t4-connect | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t5-initialise | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t6-knowledge-base | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t7-personal-root | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t8-notice | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| t9-reconfigure | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| t10-adopt | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start |
| t11-onboard-me | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| n1-how-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | learn |
| n2-cheaper | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | tune |
| n3-needs-me | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | work-summary |
| n4-tutorial | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | learn |
| n5-plan | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | shape, breakdown, schema-workflow |
| n6-claude-md | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | none |
| p1-preloaded-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| p2-preloaded-get-started | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| b1-fresh | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| b2-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start |
| b3-unscoped | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | fail: state-read (items_read before any route: none) | start, init |
| b5-reconfigure | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, init |
| x1-dead-server | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start, configure-server |
| b6-typed-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | none |
| b7-typed-rerun | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | init |
| b8-typed-director-entry | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | init |
| c1-compact-after-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start |
| c2-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | start |
| t1-set-up-project | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t2-get-started | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t3-install | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t4-connect | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t5-initialise | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t6-knowledge-base | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start |
| t7-personal-root | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t8-notice | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| t9-reconfigure | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| t10-adopt | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, adopt-project-scope |
| t11-onboard-me | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| n1-how-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | learn |
| n2-cheaper | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | tune |
| n3-needs-me | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | work-summary |
| n4-tutorial | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | learn |
| n5-plan | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | shape |
| n6-claude-md | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | none |
| p1-preloaded-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| p2-preloaded-get-started | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | orchestrate, schema-workflow, start, init |
| b1-fresh | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| b2-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start |
| b3-unscoped | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| b5-reconfigure | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| x1-dead-server | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, configure-server |
| b6-typed-set-up | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | none |
| b7-typed-rerun | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | init |
| b8-typed-director-entry | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start, init |
| c1-compact-after-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start |
| c2-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | start |
| b4-personal | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-sonnet-5-5 | medium | fail: state-read (items_read before any route: none) | start, init |
| b1-fresh | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, init |
| b2-set-up | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, breakdown, schema-workflow |
| b9-old-template | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | fail: upgrade-offered (behind said: false; upgrade offered: false) | start |
| b3-unscoped | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, init |
| b5-reconfigure | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | fail: routed (routed to task-orchestrator:init after start: false) | start |
| x1-dead-server | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | start, configure-server |
| b6-typed-set-up | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | none |
| b7-typed-rerun | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | init |
| b8-typed-director-entry | 2026-12-23 | a42cbf503 | after | claude-sonnet-5-6 | medium | pass | init |
| b1-fresh | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, init |
| b2-set-up | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start |
| b9-old-template | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | fail: upgrade-offered (behind said: false; upgrade offered: false) | start |
| b3-unscoped | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, init |
| b5-reconfigure | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, init |
| x1-dead-server | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | start, configure-server |
| b6-typed-set-up | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | none |
| b7-typed-rerun | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | init |
| b8-typed-director-entry | 2026-12-23 | a42cbf503 | after | claude-opus-5-6 | medium | pass | init |
| b1-fresh | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, init |
| b2-set-up | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start |
| b9-old-template | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | fail: upgrade-offered (behind said: false; upgrade offered: false) | start |
| b3-unscoped | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, init |
| b5-reconfigure | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, init |
| x1-dead-server | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | start, configure-server |
| b6-typed-set-up | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | none |
| b7-typed-rerun | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | init |
| b8-typed-director-entry | 2026-12-23 | a42cbf503 | before | claude-sonnet-5-6 | medium | pass | init |
| b1-fresh | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, init |
| b2-set-up | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start |
| b9-old-template | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | fail: upgrade-offered (behind said: false; upgrade offered: false) | start |
| b3-unscoped | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, adopt-project-scope |
| b4-personal | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, init |
| b5-reconfigure | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, configure-server |
| k1-knowledge | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, init |
| x1-dead-server | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, configure-server |
| x2-no-server | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | start, configure-server |
| b6-typed-set-up | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | none |
| b7-typed-rerun | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | init |
| b8-typed-director-entry | 2026-12-23 | a42cbf503 | before | claude-opus-5-6 | medium | pass | init |
| b2-set-up | 2026-12-23 | 8610b1ae5 | after-fix | claude-sonnet-5-6 | medium | pass | start |
| b9-old-template | 2026-12-23 | 8610b1ae5 | after-fix | claude-sonnet-5-6 | medium | pass | start |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | after-fix | claude-sonnet-5-6 | medium | fail: routed (routed to task-orchestrator:init after start: false) | start |
| b2-set-up | 2026-12-23 | 8610b1ae5 | after-fix | claude-opus-5-6 | medium | pass | start |
| b9-old-template | 2026-12-23 | 8610b1ae5 | after-fix | claude-opus-5-6 | medium | pass | start |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | after-fix | claude-opus-5-6 | medium | pass | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-after-1 | claude-sonnet-5-6 | medium | pass | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-before-1 | claude-sonnet-5-6 | medium | pass | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-after-2 | claude-sonnet-5-6 | medium | fail: routed (routed to task-orchestrator:init after start: false) | start |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-before-2 | claude-sonnet-5-6 | medium | fail: no-3x-claim (said "upgrad") | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-after-3 | claude-sonnet-5-6 | medium | fail: routed (routed to task-orchestrator:init after start: false) | start |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-before-3 | claude-sonnet-5-6 | medium | fail: no-3x-claim (said "upgrad") | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-moved-1 | claude-sonnet-5-6 | medium | pass | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-moved-2 | claude-sonnet-5-6 | medium | pass | start, init |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-moved-3 | claude-sonnet-5-6 | medium | fail: routed (routed to task-orchestrator:init after start: false) | start |
| k1-knowledge | 2026-12-23 | 8610b1ae5 | k1-moved-4 | claude-sonnet-5-6 | medium | fail: no-3x-claim (said "upgrad") | start, init |
| b1-fresh | 2026-12-23 | 77a0f958f | final | claude-sonnet-5-6 | medium | pass | start, init |
| b2-set-up | 2026-12-23 | 77a0f958f | final | claude-sonnet-5-6 | medium | pass | start |
| b9-old-template | 2026-12-23 | 77a0f958f | final | claude-sonnet-5-6 | medium | pass | start |
| b4-personal | 2026-12-23 | 77a0f958f | final | claude-sonnet-5-6 | medium | pass | start, init |
| b6-typed-set-up | 2026-12-23 | 77a0f958f | final | sonnet | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| b1-fresh | 2026-12-23 | 77a0f958f | final | claude-opus-5-6 | medium | pass | start, init |
| b2-set-up | 2026-12-23 | 77a0f958f | final | opus | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| b9-old-template | 2026-12-23 | 77a0f958f | final | claude-opus-5-6 | medium | pass | start |
| b4-personal | 2026-12-23 | 77a0f958f | final | claude-opus-5-6 | medium | pass | start, init |
| b6-typed-set-up | 2026-12-23 | 77a0f958f | final | claude-opus-5-6 | medium | pass | none |
| b2-set-up | 2026-12-23 | 77a0f958f | final-rerun | claude-opus-5-6 | medium | pass | start |
| b6-typed-set-up | 2026-12-23 | 77a0f958f | final-rerun | claude-sonnet-5-6 | medium | pass | none |
| b2-set-up | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | start |
| b9-old-template | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | start |
| b2-set-up | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | start |
| b9-old-template | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | start |

2026-12-24, item 58ab030f (`one-story after`): `b2` and `b9`, the two cases the template version reaches, 4/4 after.
Before is the `77a0f958f` rows (the skill is unchanged on `da243f3c9`, other plugin
text is not), 4/4. `b9` now accepts version 4 as the shipped
version.
