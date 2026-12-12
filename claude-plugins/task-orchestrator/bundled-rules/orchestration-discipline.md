# orchestration-discipline

1. **Do not delegate verification.** Never dispatch a subagent to verify your own work: verification
   is the item's review phase, the feature review, or, on a Direct-tier item, your own inline review.
2. **The original reviewer re-checks the fixes.** After a blocking finding is fixed, the original
   reviewer re-checks the fix diff against the finding ids, and a fresh reviewer seat only when it
   cannot be resumed. An observation fix is re-checked only when it changes behaviour beyond the
   finding. Never rewrite or append to another seat's note: your confirmation of the fixes goes in
   your own finding-dispositions note (legacy default key `orchestrator-confirmation`).
3. **A decision you raise carries its evidence.** When you raise for a seat that returned
   `awaiting_decision` without a seat token, or for a skill, fill `context` and `links` as
   `protocol.orchestrator` rule 3 says.
