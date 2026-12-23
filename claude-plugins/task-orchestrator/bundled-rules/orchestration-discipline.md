# orchestration-discipline

1. **Do not delegate verification.** Never dispatch a subagent to verify your own work.
2. **One-story work you built is not re-checked** (an item with no children): each defect you fix has a test that failed first. **Otherwise the original reviewer re-checks the fixes:** a blocking finding's fix diff (related fixes included), an observation fix only if it changes behaviour beyond the finding; a fresh one only if it cannot be resumed. Never write to another seat's note: confirm fixes in your own finding-dispositions note (legacy default key `orchestrator-confirmation`).
3. **A decision you raise carries its evidence.** For a token-less agent that returned `awaiting_decision`, or for a skill, fill `context` and `links` as `protocol.orchestrator` rule 3 says.
