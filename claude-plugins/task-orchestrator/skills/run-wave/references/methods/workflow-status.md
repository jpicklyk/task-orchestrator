# workflow-status

`step` asks for this judgement (a `decide` action with `decideKind` `workflow-status`) when it resumes a Method A run at phase `launched` whose notification has not arrived. `inputs` holds `runId` (the plan id) and the keys the launch recorded: `taskId`, `wfRunId` and `wfScriptPath` (each null when it was not recorded).

## Is the Workflow run still there

Look before you answer: check the host's `/workflows` list, or the status of the task `taskId` names. The run is `running` when that task is still live in this session; it is `gone` when the session was restarted, the task is not listed, or it ended with no notification reaching this session.

Do not relaunch anything here. On `gone`, `step` relaunches from the recorded keys (`resumeFromRunId`, after stopping the stale task) when this executor has the Workflow tool, else stops with the run left open, or, without them, closes the run `abandoned` for a re-plan.

## Output

Answer with `outputSchema`: `{status}`, `running` or `gone`.
