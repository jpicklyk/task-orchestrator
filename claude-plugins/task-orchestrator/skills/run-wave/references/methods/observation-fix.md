# observation-fix

`step` asks for this judgement (a `decide` action with `decideKind` `observation-fix`) once an observation fix seat's answer is saved. `inputs` holds `short`, `cycle`, `findings` (the observation ids the fix seat was given), `base` (the HEAD the reviewer judged), `worktree` and `diff` (the `git diff <base>..HEAD` command, restricted to the item's owned files; a trailing `# UNROOTED (not in pathspec): ...` comment names owned entries the restriction cannot carry, which you read yourself).

## Judging the fix diff

Read `inputs.diff` (run it as given) against the cited observations in the review register. `beyondFinding` is true when the diff changes behaviour the observations do not name: a result, a gate, an error, an output or an interface outside their cited `file:line`. It is false when the diff stays within the cited behaviour, its wording or its tests. True sends the diff to a re-review against those ids and any related fix in it; false goes on to the dispositions.

## Output

Answer with `outputSchema`: `{beyondFinding, reason?}`; `beyondFinding` is a boolean and `reason` is one line naming what the diff changed beyond the finding.
