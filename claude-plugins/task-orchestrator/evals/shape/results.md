# Shape eval results

One row per case and model, appended by `run-evals.mjs --record`.

| Case | Date | Commit | Label | Model | Effort | Result | Shape loaded |
|---|---|---|---|---|---|---|---|
| t1-break-down | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded) | no |
| t4-three-bugs | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| n1-needs-me | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | no |
| n1-needs-me | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | no |
| b1-software-delivery | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b1-software-delivery | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded) | no |
| b3-knowledge-base | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded); no-materialisation (1 create_tree, 0 docs writes, 0 attempted and 0 stored blocks) | no |
| b4-no-schema | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b7-replan | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b7-replan | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-13 | d03602805 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-13 | d03602805 | branch | claude-opus-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | ed4789d71 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | ed4789d71 | branch | claude-opus-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | ed4789d71 | branch | claude-opus-5-5 | medium | pass | yes |
| n3-log-bug | 2026-12-13 | 9adc13093 | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | 9adc13093 | branch | claude-opus-5-5 | medium | pass | no |
| b3-knowledge-base | 2026-12-13 | a97047cba | old-detection | claude-sonnet-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | a97047cba | old-detection | claude-opus-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | yes |
| n1-needs-me | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | no |
| n1-needs-me | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | no |
| b3-knowledge-base | 2026-12-13 | a97047cba | branch | claude-sonnet-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | a97047cba | branch | claude-opus-5-5 | medium | pass | yes |
| n6-small-fix | 2026-12-13 | 695855a34 | old-text-2d3d629ab | claude-sonnet-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-13 | 695855a34 | old-text-2d3d629ab | claude-opus-5-5 | medium | pass | no |
| t1-break-down | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded) | no |
| n1-needs-me | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | no |
| n1-needs-me | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | 491f1b059 | branch | sonnet | medium | error: items_read get failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n5-review-gate | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-13 | 491f1b059 | branch | opus | medium | error: items_write create failed: {"code":"client_error","kind":"transient","message":"client_error: network","retryAfterMs":null,"detail":{"reason":"network"},"fix":null,"index":null} | - |
| n5-review-gate | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | no |
| b1-software-delivery | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b1-software-delivery | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b7-replan | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b7-replan | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-13 | 491f1b059 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-13 | 491f1b059 | branch | claude-opus-5-5 | medium | pass | yes |
