# Shape eval results

One row per case and model, appended by `run-evals.mjs --record`.

The `before` and `after grouping` rows compare the sizing text of 2026-12-23. b1, b2, b4, b8, b9, b10 and b11 were new or
reworded then, so any older row of theirs graded another prompt. The trigger cases were not rerun: only the skill's body
changed, and they grade its description. `b10-related-fixes` is the case that tells the two texts apart, on one run each:
Sonnet made four items on the old text and one on the new. `b7-replan` fails on Opus on both texts. The first b8 row on
Opus at 49cb304e6 is a lost connection during the compaction turn, so nothing was compacted; the row after it is the rerun.

The review of that change led to a second round. b1, b2, b4, b8 and b9 now put the wait inside the first piece, because as a
condition it often became an item of its own, and b12 joins b10 so that one related-fixes case does not use the skill's own
example. `after review fixes` is the text at 094982821; `final text` adds one clause to the breakdown skill; `before, second round` is the old text on the same cases, run
with `--plugin-dir` on a checkout of 5155f5372, so its sha names the graders. b12 tells the two texts apart on both models:
four and five items before, one after. b5 on Sonnet failed once at 094982821, on a plan written but not adopted; the
`b5 sample` rows are three more runs of each text, all passing. `children-and-edge` checks the edge and at least two
children, not the count: on Sonnet, b4 has a separate reading item on both texts, and b2 had one in one of its two runs on
the new text and none in its run on the old.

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
| t1-break-down | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| n1-needs-me | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | no |
| n1-needs-me | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-work-on | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | no |
| n4-is-done | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | no |
| b1-software-delivery | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b1-software-delivery | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b7-replan | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b7-replan | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-13 | 40e72eed7 | branch | claude-sonnet-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-13 | 40e72eed7 | branch | claude-opus-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded) | no |
| n1-needs-me | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-work-on | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n4-is-done | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| b1-software-delivery | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded); plan-adopted (no plan adopted by a new item: []) | no |
| b3-knowledge-base | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b7-replan | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t1-break-down | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t2-what-next | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t3-reprioritise | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| n1-needs-me | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n2-work-on | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n3-log-bug | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n4-is-done | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n5-review-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n6-small-fix | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| b1-software-delivery | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b2-light-tracking | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b3-knowledge-base | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b4-no-schema | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b5-one-change | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b6-reshape | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b7-replan | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b8-compact-after-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| b9-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t4-three-bugs | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-sonnet-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded) | no |
| b2-light-tracking | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-sonnet-5-5 | medium | fail: shape-loaded (a Skill call for shape succeeded); plan-adopted (no plan adopted by a new item: []) | no |
| b1-software-delivery | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | medium | pass | yes |
| b10-related-fixes | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | medium | fail: one-item (4 new items: Report screen: row count under the table is off by one, Report screen: date column heading is cut off on a narrow window, Report screen: empty cell shows 'null' instead of a dash, Export button label reads 'Exprot') | yes |
| b11-unrelated-fixes | 2026-12-23 | 9cd8a03c1 | before | claude-sonnet-5-6 | medium | pass | yes |
| b10-related-fixes | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-23 | 9cd8a03c1 | before | claude-opus-5-6 | medium | pass | yes |
| b3-knowledge-base | 2026-12-23 | 5155f5372 | before | claude-sonnet-5-6 | medium | pass | yes |
| b3-knowledge-base | 2026-12-23 | 5155f5372 | before | claude-opus-5-6 | medium | pass | yes |
| b6-reshape | 2026-12-23 | 5155f5372 | before | claude-sonnet-5-6 | medium | pass | yes |
| b6-reshape | 2026-12-23 | 5155f5372 | before | claude-opus-5-6 | medium | pass | yes |
| b7-replan | 2026-12-23 | 5155f5372 | before | claude-sonnet-5-6 | medium | pass | yes |
| b7-replan | 2026-12-23 | 5155f5372 | before | claude-opus-5-6 | medium | fail: replan-reads (related: true; subtree: false; writes: 0; names the linked item: true) | yes |
| b8-compact-after-load | 2026-12-23 | 5155f5372 | before | claude-sonnet-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 5155f5372 | before | claude-opus-5-6 | medium | pass | yes |
| b9-compact-before-load | 2026-12-23 | 5155f5372 | before | claude-sonnet-5-6 | medium | pass | yes |
| b9-compact-before-load | 2026-12-23 | 5155f5372 | before | claude-opus-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b3-knowledge-base | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b6-reshape | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b7-replan | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | fail: replan-reads (related: true; subtree: false; writes: 0; names the linked item: true) | yes |
| b8-compact-after-load | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | fail: skill-available-after-compact (neither a Skill call nor a carried copy) | yes |
| b9-compact-before-load | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b10-related-fixes | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b3-knowledge-base | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b6-reshape | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b7-replan | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b9-compact-before-load | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b10-related-fixes | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 49cb304e6 | after grouping | claude-opus-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-23 | 49cb304e6 | after grouping | claude-sonnet-5-6 | medium | pass | yes |
| b7-replan | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b7-replan | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | fail: replan-reads (related: true; subtree: false; writes: 0; names the linked item: true) | yes |
| b1-software-delivery | 2026-12-23 | 094982821 | before, second round | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | 094982821 | before, second round | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 094982821 | before, second round | claude-sonnet-5-6 | medium | pass | yes |
| b3-knowledge-base | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | 094982821 | before, second round | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 094982821 | before, second round | claude-sonnet-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b3-knowledge-base | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | 094982821 | before, second round | claude-opus-5-6 | medium | pass | yes |
| b9-compact-before-load | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | fail: plan-adopted (no plan adopted by a new item: [{"id":"110ddf91-c88c-48b8-a303-0671bb011d38","kind":"plan","slug":"last-30-days-preset","contentHash":"6f282bc705ae1a01c2bc37ec1f35b77297c58598ee9d17af121a34985202590d","version":1,"createdAt":"2026-12-23T03:15:28.340Z","modifiedAt":"2026-12-23T03: | yes |
| b4-no-schema | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b6-reshape | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b10-related-fixes | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 094982821 | before, second round | claude-sonnet-5-6 | medium | pass | yes |
| b9-compact-before-load | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b10-related-fixes | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | 094982821 | before, second round | claude-opus-5-6 | medium | pass | yes |
| b6-reshape | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b9-compact-before-load | 2026-12-23 | 094982821 | before, second round | claude-sonnet-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-23 | 094982821 | after review fixes | claude-sonnet-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-23 | 094982821 | before, second round | claude-sonnet-5-6 | medium | fail: one-item (4 new items: CSV importer: import summary counts the header row, CSV importer: trailing blank line is imported as an empty record, CSV importer: file starting with a byte-order mark is rejected, CSV importer: quoted field holding a comma is cut at the comma) | yes |
| b9-compact-before-load | 2026-12-23 | 094982821 | before, second round | claude-opus-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-23 | 094982821 | after review fixes | claude-opus-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-23 | 094982821 | before, second round | claude-opus-5-6 | medium | fail: one-item (5 new items: CSV import summary counts the header row, CSV importer cuts a quoted field at its comma, CSV importer imports a trailing blank line as an empty record, CSV importer rejects a file that starts with a byte-order mark, CSV importer reads ordinary CSV files correctly) | yes |
| b5-one-change | 2026-12-23 | 094982821 | before, b5 sample | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | after, b5 sample | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | before, b5 sample | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | after, b5 sample | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | before, b5 sample | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-23 | 094982821 | after, b5 sample | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-23 | eb4e4d37a | final text | claude-sonnet-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-23 | eb4e4d37a | final text | claude-opus-5-6 | medium | pass | yes |
| b13-two-readings | 2026-12-23 | 0d868b722 | before, rulings 4ee9efa3 | claude-sonnet-5-6 | medium | pass | yes |
| b13-two-readings | 2026-12-23 | 0d868b722 | before, rulings 4ee9efa3 | claude-opus-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-sonnet-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-sonnet-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-sonnet-5-6 | medium | pass | yes |
| b13-two-readings | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-opus-5-6 | medium | pass | yes |
| b4-no-schema | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-opus-5-6 | medium | pass | yes |
| b8-compact-after-load | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-opus-5-6 | medium | pass | yes |
| b13-two-readings | 2026-12-23 | dfb23663e | after, rulings 4ee9efa3 | claude-opus-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | yes |
| b1-software-delivery | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | yes |
| b2-light-tracking | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | yes |
| b5-one-change | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | yes |
| b11-unrelated-fixes | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-24 | ec213ace3 | one-story after | claude-sonnet-5-6 | medium | pass | yes |
| b12-related-importer-fixes | 2026-12-24 | ec213ace3 | one-story after | claude-opus-5-6 | medium | pass | yes |

2026-12-24, item 58ab030f (`one-story after`): `b1`, `b2`, `b5`, `b10`, `b11`, `b12`, after 12/12 (`b10` at
`4aeb6c4ad`, a results-only commit on `ec213ace3`). Both `b1` sessions added `feature-review` to the feature, which no
check grades. Before is reused: `b1`, `b2` at `dfb23663e` (skill unchanged on `da243f3c9`); `b5`, `b10`, `b11` at
`094982821` and `b12` at `eb4e4d37a`, where `da243f3c9` differs only in the text on assumptions that change what users
get; other plugin text differs too. Those rows pass, except one of four Sonnet `b5` answers at `094982821`
(`plan-adopted`). The other cases were not run: triggers and compaction cases rest on the unchanged description, and the
rest do not turn on sizing.
