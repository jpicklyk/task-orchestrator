# orchestration-discipline

1. **Do not delegate verification.** Never dispatch a subagent to verify your own work.
2. **The original reviewer re-checks the fixes:** blocking and reported related fix diffs against the finding ids, observation ones only if behaviour changes beyond them; a fresh one only if it cannot be resumed. Never write to another seat's note: confirm fixes in your own finding-dispositions note (legacy default key `orchestrator-confirmation`).
3. **A decision you raise carries its evidence.** For a token-less agent that returned `awaiting_decision`, or for a skill, fill `context` and `links` as `protocol.orchestrator` rule 3 says.
