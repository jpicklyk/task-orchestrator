| Criteria | Tier | Pipeline |
|----------|------|----------|
| 1-2 files, known fix, no migration/new API | **Direct** | Orchestrator edits, tests, reviews inline |
| 3-10 files, single logical unit, clear or explorable scope | **Delegated** | The session builds it on the item and checks its own work; a separate reviewer only when the item holds review notes for one |
| 11+ files, multiple independent work streams, dependency edges | **Parallel** | Worktree agents as a wave, each self-reviewed; one feature review of the parent |

**Force-UP signals** (bump tier regardless of file count):
- Database migration -> min Delegated
- New public API surface -> min Delegated
- Multiple independent work streams -> Parallel
- User says "let's plan" / collaborative language -> min Delegated

**Force-DOWN signals:**
- The scope is one result, however many files -> max Delegated
- User says "just fix it" / "quick" -> Direct (unless complexity contradicts)
- The item's type resolves to the `default` schema, or the item is schema-free -> eligible for Direct

Thresholds and signals are data: `tiers` in the plugin's `dispatch-policy.json`. When the project dispatch overlay `.taskorchestrator/dispatch-policy.json` sets `tiers` beside the project config, the table in force is the output of `node <plugin root>/scripts/tier-policy.mjs`.
