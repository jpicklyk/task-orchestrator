# orchestration-discipline

1. **Do not delegate verification** of your own work.
2. **A standalone, childless item you built gets no re-check**: each defect you fix has a test that failed first. **Otherwise the original reviewer re-checks** a blocking finding's fix diff (related fixes included) and an observation fix only if it changes behaviour beyond the finding; a fresh one only if resume fails. Confirm fixes in your finding-dispositions note (`orchestrator-confirmation`), never another seat's.
3. **A decision you raise carries its evidence.** For a token-less `awaiting_decision` or a skill, fill `context` and `links` per `protocol.orchestrator` rule 3.
